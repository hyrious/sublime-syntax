import type {
  CompiledAction,
  CompiledCapture,
  CompiledContext,
  CompiledEngine,
  CompiledHighlighter,
  CompiledLanguage,
  CompiledPattern,
  CompiledSymbolRule,
  ContextId,
  ScopeId,
  SyntaxId,
} from "../ir.ts";
import {
  compileTmPreferences,
  parseSymbolTransformationSpecs,
} from "../indexer/preferences.ts";
import { parseSelectorAst } from "../selector/index.ts";
import {
  loadRawSyntax,
  type RawContextItem,
  type RawContextTarget,
  type RawSyntax,
} from "./loader.ts";
import { optimizeEngine, type OptimizeEngineOptions } from "./optimize.ts";
import { RegexPool, type RegexTranspileOptions } from "./regex.ts";

export interface SymbolRuleInput {
  readonly selector: string;
  readonly kind?: string;
  readonly transformation?: string;
}

export interface CompileEngineOptions extends RegexTranspileOptions {
  // Map of syntax path to raw `.sublime-syntax` YAML source.
  readonly files: Record<string, string>;
  // Explicit entry syntax paths to expose as languages.
  // Defaults to all non-hidden syntaxes in `files` that define a `main` context.
  readonly entries?: readonly string[];
  // Include syntaxes with `hidden: true` when `entries` is omitted (default: false).
  readonly includeHidden?: boolean;
  // Map of `.tmPreferences` file path to raw XML source.
  readonly preferences?: Record<string, string>;
  // Additional explicit symbol rules to precompile into the engine.
  readonly symbolRules?: readonly SymbolRuleInput[];
  // Accept `version: 1` syntaxes and execute them with v2 semantics.
  readonly allowVersion1AsV2?: boolean;
  // Skip patterns referencing an external `scope:...` not present in `files` (default: true).
  readonly ignoreMissingScopeRefs?: boolean;
  // Run compile-time optimization pass (include flattening + dead context/regex elimination).
  // Pass `false` to disable, or an options object to customize. Default: `{ flattenIncludes: "smart" }`.
  readonly optimize?: boolean | OptimizeEngineOptions;
}

export interface CompileSyntaxOptions extends RegexTranspileOptions {
  // Entry syntax path, e.g. `Packages/Go/Go.sublime-syntax`.
  readonly entry: string;
  // Map of syntax path to raw YAML source.
  readonly files: Record<string, string>;
  // Accept `version: 1` syntaxes and execute them with v2 semantics.
  readonly allowVersion1AsV2?: boolean;
  // Skip patterns referencing an external `scope:...` not present in `files`.
  readonly ignoreMissingScopeRefs?: boolean;
}

interface ResolvedSyntax {
  readonly path: string;
  readonly name: string | undefined;
  readonly scope: string;
  readonly version: number;
  readonly fileExtensions: readonly string[];
  readonly firstLineMatch: string | undefined;
  readonly hidden: boolean;
  readonly variables: Record<string, string>;
  readonly contexts: Record<string, RawContextItem[]>;
}

const META_KEYS = new Set([
  "meta_scope",
  "meta_content_scope",
  "meta_include_prototype",
  "clear_scopes",
  "meta_prepend",
  "meta_append",
]);

function isMetaItem(item: RawContextItem): boolean {
  const keys = Object.keys(item);
  return keys.length > 0 && keys.every((k) => META_KEYS.has(k));
}

function splitMetaAndBody(items: RawContextItem[]): {
  meta: RawContextItem[];
  body: RawContextItem[];
} {
  const meta: RawContextItem[] = [];
  const body: RawContextItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (isMetaItem(item)) {
      meta.push(item);
    } else {
      body.push(item);
    }
  }
  return { meta, body };
}

function mergeContextItems(
  parentItems: RawContextItem[],
  childItems: RawContextItem[],
  diag: string,
): RawContextItem[] {
  const child = splitMetaAndBody(childItems);
  let prepend = false;
  let append = false;
  const cleanChildMeta: RawContextItem[] = [];

  for (const m of child.meta) {
    if (m.meta_prepend) prepend = true;
    if (m.meta_append) append = true;
    const copy: RawContextItem = { ...m };
    delete copy.meta_prepend;
    delete copy.meta_append;
    if (Object.keys(copy).length > 0) {
      cleanChildMeta.push(copy);
    }
  }

  if (prepend && append) {
    throw new Error(`Context cannot specify both meta_prepend and meta_append (${diag})`);
  }

  if (!prepend && !append) {
    return [...cleanChildMeta, ...child.body];
  }

  const parent = splitMetaAndBody(parentItems);
  const mergedMeta = [...parent.meta, ...cleanChildMeta];
  const mergedBody = prepend
    ? [...child.body, ...parent.body]
    : [...parent.body, ...child.body];
  return [...mergedMeta, ...mergedBody];
}

function expandVariables(
  pattern: string,
  variables: Record<string, string>,
  diag: string,
  visiting = new Set<string>(),
): string {
  return pattern.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (full, name: string) => {
    if (!(name in variables)) {
      return full;
    }
    if (visiting.has(name)) {
      throw new Error(`Circular variable reference "{{${name}}}" in ${diag}`);
    }
    visiting.add(name);
    const expanded = expandVariables(variables[name], variables, diag, visiting);
    visiting.delete(name);
    return expanded;
  });
}

function deriveLanguageName(raw: RawSyntax): string {
  if (raw.name && raw.name.trim().length > 0) return raw.name.trim();
  const base = raw.path.split("/").pop() ?? raw.path;
  return base.replace(/\.sublime-syntax$/i, "");
}

function slugifyLanguageId(name: string): string {
  return name
    .toLowerCase()
    .replace(/\+\+/g, "pp")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Compile any number of `.sublime-syntax` (v2) YAML sources and optional `.tmPreferences`
// symbol rules into a unified multi-language `CompiledEngine` IR with shared deduplicated
// scopes, contexts, and regexes.
export function compileEngine(options: CompileEngineOptions): CompiledEngine {
  const rawSyntaxes = new Map<string, RawSyntax>();
  for (const [path, yamlSource] of Object.entries(options.files)) {
    rawSyntaxes.set(path, loadRawSyntax(path, yamlSource));
  }

  if (rawSyntaxes.size == 0) {
    throw new Error("compileEngine requires at least one syntax file in `files`");
  }

  const resolvedCache = new Map<string, ResolvedSyntax>();
  const resolvingStack = new Set<string>();

  const basenameToPath = new Map<string, string>();
  for (const path of rawSyntaxes.keys()) {
    const slashIdx = path.lastIndexOf("/");
    const base = slashIdx == -1 ? path : path.slice(slashIdx + 1);
    if (!basenameToPath.has(base)) {
      basenameToPath.set(base, path);
    }
  }

  function resolveSyntaxPath(fromPath: string, refPath: string): string {
    if (rawSyntaxes.has(refPath)) return refPath;
    if (!refPath.includes("/")) {
      // Search same directory, then parent directories, then global basename lookup (Sublime Text behavior).
      let dirEnd = fromPath.lastIndexOf("/");
      while (dirEnd != -1) {
        const candidate = fromPath.slice(0, dirEnd + 1) + refPath;
        if (rawSyntaxes.has(candidate)) return candidate;
        dirEnd = fromPath.lastIndexOf("/", dirEnd - 1);
      }
      const byBase = basenameToPath.get(refPath);
      if (byBase != null) return byBase;
    }
    return refPath;
  }

  function resolveSyntax(path: string): ResolvedSyntax {
    const cached = resolvedCache.get(path);
    if (cached != null) return cached;

    if (resolvingStack.has(path)) {
      throw new Error(`Circular syntax inheritance detected involving "${path}"`);
    }
    const raw = rawSyntaxes.get(path);
    if (raw == null) {
      throw new Error(`Referenced syntax "${path}" not found in files`);
    }

    if (raw.version != 2 && !options.allowVersion1AsV2) {
      throw new Error(
        `Syntax "${path}" uses version ${raw.version}; compiler targets version 2 (pass allowVersion1AsV2: true to force v2 semantics)`,
      );
    }

    resolvingStack.add(path);

    let variables: Record<string, string> = {};
    const contexts: Record<string, RawContextItem[]> = {};
    let inheritedExtensions: string[] = [];
    let inheritedFirstLine: string | undefined = undefined;

    for (const parentRef of raw.extends) {
      const parentPath = resolveSyntaxPath(path, parentRef);
      const parent = resolveSyntax(parentPath);
      variables = { ...variables, ...parent.variables };
      for (const [ctxName, items] of Object.entries(parent.contexts)) {
        contexts[ctxName] = items;
      }
      if (parent.fileExtensions.length > 0) {
        inheritedExtensions = [...parent.fileExtensions];
      }
      if (parent.firstLineMatch != null) {
        inheritedFirstLine = parent.firstLineMatch;
      }
    }

    variables = { ...variables, ...raw.variables };

    for (const [ctxName, items] of Object.entries(raw.contexts)) {
      if (ctxName in contexts) {
        contexts[ctxName] = mergeContextItems(contexts[ctxName], items, `${path}#${ctxName}`);
      } else {
        contexts[ctxName] = items;
      }
    }

    resolvingStack.delete(path);

    const resolved: ResolvedSyntax = {
      path,
      name: raw.name,
      scope: raw.scope,
      version: raw.version,
      fileExtensions: raw.fileExtensions.length > 0 ? raw.fileExtensions : inheritedExtensions,
      firstLineMatch: raw.firstLineMatch ?? inheritedFirstLine,
      hidden: raw.hidden,
      variables,
      contexts,
    };
    resolvedCache.set(path, resolved);
    return resolved;
  }

  // Build scope-to-syntax path index; prefer non-hidden syntaxes when multiple share a scope.
  const scopeToPath = new Map<string, string>();
  for (const [path, raw] of rawSyntaxes) {
    if (!raw.scope) continue;
    const existing = scopeToPath.get(raw.scope);
    if (existing == null || (rawSyntaxes.get(existing)?.hidden && !raw.hidden)) {
      scopeToPath.set(raw.scope, path);
    }
  }

  const scopes: string[] = [];
  const scopeIntern = new Map<string, ScopeId>();
  const regexPool = new RegexPool({
    target: options.target,
    accuracy: options.accuracy,
  });

  function internScope(name: string): ScopeId {
    const existing = scopeIntern.get(name);
    if (existing != null) return existing;
    const id = scopes.length;
    scopes.push(name);
    scopeIntern.set(name, id);
    return id;
  }

  function parseScopeList(raw?: string): ScopeId[] {
    if (!raw) return [];
    const trimmed = raw.trim();
    if (!trimmed) return [];
    return trimmed.split(/\s+/).map(internScope);
  }

  function parseCaptures(
    raw?: Record<string | number, string>,
  ): CompiledCapture[] | undefined {
    if (raw == null) return undefined;
    const result: CompiledCapture[] = [];
    for (const [k, v] of Object.entries(raw)) {
      const group = Number(k);
      if (!Number.isInteger(group) || group < 0) continue;
      const ids = parseScopeList(v);
      if (ids.length > 0) {
        result.push({ group, scopes: ids });
      }
    }
    if (result.length == 0) return undefined;
    result.sort((a, b) => a.group - b.group);
    return result;
  }

  const syntaxPathToId = new Map<string, SyntaxId>();
  const prototypes: number[] = [];
  const syntaxRootScopes: ScopeId[][] = [];
  const syntaxVersions: number[] = [];
  const contexts: CompiledContext[] = [];
  const namedContextIds = new Map<string, ContextId>();
  const ignoreMissingScopeRefs = options.ignoreMissingScopeRefs ?? true;

  function ensureSyntaxId(path: string): { syntaxId: SyntaxId; resolved: ResolvedSyntax } {
    const resolved = resolveSyntax(path);
    let syntaxId = syntaxPathToId.get(path);
    if (syntaxId != null) {
      return { syntaxId, resolved };
    }

    syntaxId = syntaxPathToId.size;
    syntaxPathToId.set(path, syntaxId);
    prototypes.push(-1);
    syntaxRootScopes.push(parseScopeList(resolved.scope));
    syntaxVersions.push(resolved.version);

    if ("prototype" in resolved.contexts) {
      prototypes[syntaxId] = compileNamedContext(path, "prototype");
    }

    return { syntaxId, resolved };
  }

  function resolveRefString(
    currentPath: string,
    ref: string,
  ): { targetPath: string; targetCtx: string } | null {
    if (ref.startsWith("scope:")) {
      const rest = ref.slice("scope:".length);
      const hashIdx = rest.indexOf("#");
      const scopeName = hashIdx == -1 ? rest : rest.slice(0, hashIdx);
      const ctxName = hashIdx == -1 ? "main" : rest.slice(hashIdx + 1);
      const targetPath = scopeToPath.get(scopeName);
      if (targetPath == null) {
        if (ignoreMissingScopeRefs) return null;
        throw new Error(`Cannot resolve scope reference "${ref}" from "${currentPath}"`);
      }
      return { targetPath, targetCtx: ctxName };
    }

    if (ref.includes("/") || ref.endsWith(".sublime-syntax") || ref.includes("#")) {
      const hashIdx = ref.indexOf("#");
      const pathPart = hashIdx == -1 ? ref : ref.slice(0, hashIdx);
      const ctxName = hashIdx == -1 ? "main" : ref.slice(hashIdx + 1);
      const targetPath = pathPart ? resolveSyntaxPath(currentPath, pathPart) : currentPath;
      if (!rawSyntaxes.has(targetPath) && ignoreMissingScopeRefs) {
        return null;
      }
      return { targetPath, targetCtx: ctxName };
    }

    return { targetPath: currentPath, targetCtx: ref };
  }

  function compileNamedContext(syntaxPath: string, ctxName: string): ContextId {
    const key = `${syntaxPath}#${ctxName}`;
    const existing = namedContextIds.get(key);
    if (existing != null) return existing;

    const { syntaxId, resolved } = ensureSyntaxId(syntaxPath);
    const items = resolved.contexts[ctxName];
    if (items == null) {
      throw new Error(`Context "${ctxName}" not found in "${syntaxPath}"`);
    }

    const id = contexts.length;
    namedContextIds.set(key, id);

    // Reserve slot before compiling body to handle recursive references.
    const placeholder: CompiledContext = {
      id,
      syntaxId,
      name: key,
      metaScope: [],
      metaContentScope: [],
      metaIncludePrototype: ctxName != "prototype",
      clearScopes: undefined,
      patterns: [],
    };
    contexts.push(placeholder);

    populateContext(placeholder, resolved, items, ctxName == "prototype", key);
    return id;
  }

  // When a push/set/branch targets another syntax's `main` context (e.g. `push: scope:source.sql`),
  // Sublime pushes that foreign syntax's top-level `scope` in addition to `main`'s own meta scopes.
  function compileExternalMainContext(syntaxPath: string): ContextId {
    const key = `${syntaxPath}#__ext_main__`;
    const existing = namedContextIds.get(key);
    if (existing != null) return existing;

    const mainId = compileNamedContext(syntaxPath, "main");
    const mainCtx = contexts[mainId];
    const rootScopes = syntaxRootScopes[mainCtx.syntaxId] ?? [];
    if (rootScopes.length == 0) {
      namedContextIds.set(key, mainId);
      return mainId;
    }

    const id = contexts.length;
    namedContextIds.set(key, id);
    contexts.push({
      id,
      syntaxId: mainCtx.syntaxId,
      name: key,
      metaScope: [...rootScopes, ...mainCtx.metaScope],
      metaContentScope: [...mainCtx.metaContentScope],
      metaIncludePrototype: mainCtx.metaIncludePrototype,
      clearScopes: mainCtx.clearScopes,
      patterns: [{ kind: "include", target: mainId, applyPrototype: false }],
    });
    return id;
  }

  function compileAnonymousContext(
    resolved: ResolvedSyntax,
    syntaxId: SyntaxId,
    items: RawContextItem[],
    isWithPrototype: boolean,
    diag: string,
  ): ContextId {
    const id = contexts.length;
    const ctx: CompiledContext = {
      id,
      syntaxId,
      name: diag,
      metaScope: [],
      metaContentScope: [],
      metaIncludePrototype: !isWithPrototype,
      clearScopes: undefined,
      patterns: [],
    };
    contexts.push(ctx);
    populateContext(ctx, resolved, items, isWithPrototype, diag);
    return id;
  }

  function compileTargets(
    resolved: ResolvedSyntax,
    syntaxId: SyntaxId,
    target: RawContextTarget,
    diag: string,
  ): ContextId[] | null {
    const resolveTargetRef = (ref: { targetPath: string; targetCtx: string }): ContextId =>
      ref.targetPath != resolved.path && ref.targetCtx == "main"
        ? compileExternalMainContext(ref.targetPath)
        : compileNamedContext(ref.targetPath, ref.targetCtx);

    if (typeof target == "string") {
      const ref = resolveRefString(resolved.path, target);
      if (ref == null) return null;
      return [resolveTargetRef(ref)];
    }

    if (Array.isArray(target)) {
      if (target.length == 0) {
        return [compileAnonymousContext(resolved, syntaxId, [], false, `${diag}:anon`)];
      }
      const first = target[0];
      if (typeof first == "string" || Array.isArray(first)) {
        const result: ContextId[] = [];
        for (let i = 0; i < target.length; i++) {
          const entry = target[i];
          if (typeof entry == "string") {
            const ref = resolveRefString(resolved.path, entry);
            if (ref == null) return null;
            result.push(resolveTargetRef(ref));
          } else if (Array.isArray(entry)) {
            result.push(
              compileAnonymousContext(
                resolved,
                syntaxId,
                entry as RawContextItem[],
                false,
                `${diag}:anon[${i}]`,
              ),
            );
          } else {
            throw new Error(`Invalid context target entry in ${diag}`);
          }
        }
        return result;
      }

      return [
        compileAnonymousContext(
          resolved,
          syntaxId,
          target as RawContextItem[],
          false,
          `${diag}:anon`,
        ),
      ];
    }

    throw new Error(`Invalid push/set target in ${diag}`);
  }

  function populateContext(
    ctx: CompiledContext,
    resolved: ResolvedSyntax,
    items: RawContextItem[],
    forceNoPrototype: boolean,
    diag: string,
  ): void {
    const { meta, body } = splitMetaAndBody(items);

    for (const m of meta) {
      if (m.meta_scope != null) {
        ctx.metaScope.push(...parseScopeList(m.meta_scope));
      }
      if (m.meta_content_scope != null) {
        ctx.metaContentScope.push(...parseScopeList(m.meta_content_scope));
      }
      if (m.meta_include_prototype != null) {
        ctx.metaIncludePrototype = Boolean(m.meta_include_prototype);
      }
      if (m.clear_scopes != null) {
        if (m.clear_scopes === true) {
          ctx.clearScopes = "all";
        } else if (typeof m.clear_scopes == "number" && m.clear_scopes > 0) {
          ctx.clearScopes = m.clear_scopes;
        }
      }
    }

    if (forceNoPrototype) {
      ctx.metaIncludePrototype = false;
    }

    const patterns: CompiledPattern[] = [];

    for (let i = 0; i < body.length; i++) {
      const item = body[i];
      const itemDiag = `${diag}[${i}]`;

      if (item.include != null) {
        const ref = resolveRefString(resolved.path, item.include);
        if (ref == null) continue;
        const targetId = compileNamedContext(ref.targetPath, ref.targetCtx);
        patterns.push({
          kind: "include",
          target: targetId,
          applyPrototype: Boolean(item.apply_prototype),
        });
        continue;
      }

      if (item.match == null) {
        throw new Error(`Pattern item must specify either "match" or "include" in ${itemDiag}`);
      }

      const expandedMatch = expandVariables(
        String(item.match),
        resolved.variables,
        itemDiag,
      );
      const regexId = regexPool.compile(expandedMatch, itemDiag);
      const scope = parseScopeList(item.scope);
      const captures = parseCaptures(item.captures);

      let popCount = 0;
      if (item.pop === true) {
        popCount = 1;
      } else if (typeof item.pop == "number" && item.pop > 0) {
        popCount = item.pop;
      }

      let action: CompiledAction | undefined = undefined;

      if (item.fail != null) {
        action = { kind: "fail", branchPoint: String(item.fail) };
      } else if (item.branch != null) {
        if (!item.branch_point) {
          throw new Error(`"branch" requires a "branch_point" in ${itemDiag}`);
        }
        const alternatives = compileTargets(
          resolved,
          ctx.syntaxId,
          item.branch,
          `${itemDiag}.branch`,
        );
        if (alternatives == null) continue;
        action = {
          kind: "branch",
          branchPoint: String(item.branch_point),
          alternatives,
          pop: popCount,
        };
      } else if (item.push != null) {
        const targets = compileTargets(
          resolved,
          ctx.syntaxId,
          item.push,
          `${itemDiag}.push`,
        );
        if (targets == null) continue;
        action = {
          kind: "push",
          targets,
          pop: popCount,
        };
      } else if (item.set != null) {
        const targets = compileTargets(
          resolved,
          ctx.syntaxId,
          item.set,
          `${itemDiag}.set`,
        );
        if (targets == null) continue;
        action = {
          kind: "set",
          targets,
          pop: popCount,
        };
      } else if (item.embed != null) {
        if (item.escape == null) {
          throw new Error(`"embed" requires an "escape" pattern in ${itemDiag}`);
        }
        const ref = resolveRefString(resolved.path, item.embed);
        if (ref == null) continue;
        const targetId = compileNamedContext(ref.targetPath, ref.targetCtx);
        const expandedEscape = expandVariables(
          String(item.escape),
          resolved.variables,
          `${itemDiag}.escape`,
        );
        const escapeRegexId = regexPool.compile(expandedEscape, `${itemDiag}.escape`, true);
        action = {
          kind: "embed",
          target: targetId,
          embedScope: parseScopeList(item.embed_scope),
          escape: escapeRegexId,
          escapeCaptures: parseCaptures(item.escape_captures),
          pop: popCount,
        };
      } else if (popCount > 0) {
        action = { kind: "pop", count: popCount };
      }

      let withPrototype: ContextId | undefined = undefined;
      if (item.with_prototype != null) {
        withPrototype = compileAnonymousContext(
          resolved,
          ctx.syntaxId,
          item.with_prototype,
          true,
          `${itemDiag}.with_prototype`,
        );
      }

      patterns.push({
        kind: "match",
        regex: regexId,
        scope,
        captures,
        action,
        withPrototype,
      });
    }

    ctx.patterns = patterns;
  }

  // Determine entry syntaxes to expose in the compiled engine.
  let entryPaths: string[];
  if (options.entries != null && options.entries.length > 0) {
    entryPaths = [];
    for (const entry of options.entries) {
      if (!rawSyntaxes.has(entry)) {
        throw new Error(`Entry syntax "${entry}" not found in files`);
      }
      entryPaths.push(entry);
    }
  } else {
    const includeHidden = options.includeHidden ?? false;
    entryPaths = [];
    for (const [path, raw] of rawSyntaxes) {
      if (!includeHidden && raw.hidden) continue;
      const resolved = resolveSyntax(path);
      if ("main" in resolved.contexts) {
        entryPaths.push(path);
      }
    }
    // Fallback: if all provided syntaxes were hidden, include any with `main`.
    if (entryPaths.length == 0) {
      for (const path of rawSyntaxes.keys()) {
        const resolved = resolveSyntax(path);
        if ("main" in resolved.contexts) {
          entryPaths.push(path);
        }
      }
    }
  }

  const usedIds = new Set<string>();
  const languages: CompiledLanguage[] = [];

  for (const entryPath of entryPaths) {
    const { syntaxId, resolved } = ensureSyntaxId(entryPath);
    const rootContext = compileNamedContext(entryPath, "main");
    const rootScopes = syntaxRootScopes[syntaxId] ?? [];
    const raw = rawSyntaxes.get(entryPath)!;
    const name = deriveLanguageName(raw);
    let id = slugifyLanguageId(name) || slugifyLanguageId(resolved.scope) || `lang-${syntaxId}`;
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix++;
      id = `${id}-${suffix}`;
    }
    usedIds.add(id);

    let firstLineMatch = -1;
    if (resolved.firstLineMatch != null) {
      try {
        firstLineMatch = regexPool.compile(
          resolved.firstLineMatch,
          `${entryPath}#first_line_match`,
        );
      } catch {
        firstLineMatch = -1;
      }
    }

    languages.push({
      id,
      name,
      scope: resolved.scope,
      path: entryPath,
      syntaxId,
      rootContext,
      rootScopes,
      fileExtensions: resolved.fileExtensions.map((ext) =>
        ext.startsWith(".") ? ext.slice(1).toLowerCase() : ext.toLowerCase(),
      ),
      firstLineMatch,
      hidden: resolved.hidden,
    });
  }

  // Precompile `.tmPreferences` and explicit symbol rules.
  const compiledRules: CompiledSymbolRule[] = [];
  if (options.preferences != null) {
    for (const [prefPath, xml] of Object.entries(options.preferences)) {
      const base = prefPath.split("/").pop()?.replace(/\.tmPreferences$/i, "");
      const rule = compileTmPreferences(xml, base);
      if (rule != null) {
        compiledRules.push(rule);
      }
    }
  }
  if (options.symbolRules != null) {
    for (const input of options.symbolRules) {
      const transforms = input.transformation
        ? parseSymbolTransformationSpecs(input.transformation)
        : undefined;
      compiledRules.push({
        selectorRaw: input.selector.trim(),
        selectorAst: parseSelectorAst(input.selector),
        kind: input.kind,
        transformations: transforms != null && transforms.length > 0 ? transforms : undefined,
      });
    }
  }

  const hasNonV2 = syntaxVersions.some((v) => v != 2);
  const rawEngine: CompiledEngine = {
    formatVersion: 2,
    syntaxVersion: 2,
    scopes,
    contexts,
    regexes: regexPool.regexes,
    prototypes,
    syntaxRootScopes,
    syntaxVersions: hasNonV2 ? syntaxVersions : undefined,
    languages,
    symbolRules: compiledRules.length > 0 ? compiledRules : undefined,
    flattened: false,
  };

  if (options.optimize === false) {
    return rawEngine;
  }

  return optimizeEngine(rawEngine, typeof options.optimize === "object" ? options.optimize : undefined);
}

// Compile a single entry `.sublime-syntax` (v2) into a `CompiledHighlighter` IR.
export function compileSyntax(options: CompileSyntaxOptions): CompiledHighlighter {
  const engine = compileEngine({
    files: options.files,
    entries: [options.entry],
    allowVersion1AsV2: options.allowVersion1AsV2,
    ignoreMissingScopeRefs: options.ignoreMissingScopeRefs,
    target: options.target,
    accuracy: options.accuracy,
    optimize: false,
  });
  const lang = engine.languages[0];
  return {
    formatVersion: 1,
    syntaxVersion: 2,
    rootContext: lang.rootContext,
    rootScopes: lang.rootScopes,
    scopes: engine.scopes,
    contexts: engine.contexts,
    regexes: engine.regexes,
    prototypes: engine.prototypes,
    syntaxRootScopes: engine.syntaxRootScopes,
    syntaxVersions: engine.syntaxVersions,
    flattened: engine.flattened,
  };
}
