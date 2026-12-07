import { parse as parseYaml } from "yaml";

export interface RawSyntax {
  path: string;
  name?: string;
  scope: string;
  version: number;
  fileExtensions: string[];
  firstLineMatch?: string;
  hidden: boolean;
  extends: string[];
  variables: Record<string, string>;
  contexts: Record<string, RawContextItem[]>;
}

export type RawContextRef = string | RawContextItem[];
export type RawContextTarget = RawContextRef | RawContextRef[];

export interface RawContextItem {
  // Context meta directives (must appear at start of context)
  meta_scope?: string;
  meta_content_scope?: string;
  meta_include_prototype?: boolean;
  clear_scopes?: number | boolean;
  meta_prepend?: boolean;
  meta_append?: boolean;

  // Include directive
  include?: string;
  apply_prototype?: boolean;

  // Match directive
  match?: string;
  scope?: string;
  captures?: Record<string | number, string>;

  // Actions
  pop?: boolean | number;
  push?: RawContextTarget;
  set?: RawContextTarget;
  embed?: string;
  embed_scope?: string;
  escape?: string;
  escape_captures?: Record<string | number, string>;
  with_prototype?: RawContextItem[];

  // Unsupported in POC M1 (detected for clear diagnostics)
  branch?: RawContextRef[];
  branch_point?: string;
  fail?: string;
}

export function loadRawSyntax(path: string, yamlSource: string): RawSyntax {
  const doc = parseYaml(yamlSource);
  if (!doc || typeof doc !== "object") {
    throw new Error(`Invalid syntax YAML in "${path}": expected a mapping object`);
  }

  const version = doc.version === undefined ? 1 : Number(doc.version);
  if (version !== 2 && version !== 1) {
    throw new Error(`Unsupported syntax version ${String(doc.version)} in "${path}"`);
  }

  const scope = typeof doc.scope === "string" ? doc.scope : "";
  const extendsRaw = doc.extends;
  let extendsList: string[] = [];
  if (typeof extendsRaw === "string") {
    extendsList = [extendsRaw];
  } else if (Array.isArray(extendsRaw)) {
    extendsList = extendsRaw.map(String);
  }

  const variables: Record<string, string> = {};
  if (doc.variables && typeof doc.variables === "object") {
    for (const [k, v] of Object.entries(doc.variables)) {
      if (v !== undefined && v !== null) {
        variables[k] = String(v);
      }
    }
  }

  const contexts: Record<string, RawContextItem[]> = {};
  if (doc.contexts && typeof doc.contexts === "object") {
    for (const [name, items] of Object.entries(doc.contexts)) {
      if (!Array.isArray(items)) {
        throw new Error(`Context "${name}" in "${path}" must be a sequence`);
      }
      contexts[name] = items as RawContextItem[];
    }
  }

  const fileExtensions: string[] = [];
  if (Array.isArray(doc.file_extensions)) {
    for (const ext of doc.file_extensions) {
      if (ext !== undefined && ext !== null) {
        fileExtensions.push(String(ext));
      }
    }
  }

  const firstLineMatch =
    typeof doc.first_line_match === "string" && doc.first_line_match.length > 0
      ? doc.first_line_match
      : undefined;

  return {
    path,
    name: typeof doc.name === "string" ? doc.name : undefined,
    scope,
    version,
    fileExtensions,
    firstLineMatch,
    hidden: Boolean(doc.hidden),
    extends: extendsList,
    variables,
    contexts,
  };
}
