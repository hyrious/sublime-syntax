import type {
  CompiledAction,
  CompiledCapture,
  CompiledContext,
  CompiledEngine,
  CompiledLanguage,
  CompiledPattern,
  CompiledRegex,
  CompiledSymbolRule,
  SelectorAstNode,
} from "../ir.ts";
import type {
  PackedAction,
  PackedCapture,
  PackedContext,
  PackedLanguage,
  PackedPattern,
  PackedSelectorAst,
} from "../runtime/bundle.ts";

export type EngineFeature = "highlight" | "index";

export interface EmitEngineOptions {
  // Output format: "esm" (default, uses packed tuples) or "json".
  readonly format?: "esm" | "json";
  // Core runtime package specifier imported by generated ESM (default: "@hyrious/sublime-syntax/core").
  readonly runtimeImport?: string;
  // Enabled engine features (default: ["highlight", "index"]).
  readonly features?: readonly EngineFeature[];
  // Emit a companion TypeScript declaration string (`dts`) alongside ESM output.
  readonly emitDts?: boolean;
  // Map optional ESM context entry points to the language IDs that enable them.
  readonly optionalContexts?: Readonly<Record<number, string>>;
  // Pretty-print output (default: false — compact single-line payloads).
  readonly pretty?: boolean;
}

export interface EmittedEngine {
  readonly code: string;
  readonly dts?: string;
}

function packCaptures(
  captures: readonly CompiledCapture[] | undefined,
): PackedCapture[] | 0 {
  if (captures == null || captures.length == 0) return 0;
  return captures.map((c) => [c.group, c.scopes]);
}

function packAction(action: CompiledAction | undefined): PackedAction | 0 {
  if (action == null) return 0;
  switch (action.kind) {
    case "pop":
      return [0, action.count];
    case "push":
      return action.pop > 0 ? [1, action.targets, action.pop] : [1, action.targets];
    case "set":
      return action.pop > 0 ? [2, action.targets, action.pop] : [2, action.targets];
    case "embed": {
      const caps = packCaptures(action.escapeCaptures);
      if (action.pop > 0) {
        return [3, action.target, action.embedScope, action.escape, caps, action.pop];
      }
      if (caps !== 0) {
        return [3, action.target, action.embedScope, action.escape, caps];
      }
      return [3, action.target, action.embedScope, action.escape];
    }
    case "branch":
      return action.pop > 0
        ? [4, action.branchPoint, action.alternatives, action.pop]
        : [4, action.branchPoint, action.alternatives];
    case "fail":
      return [5, action.branchPoint];
  }
}

function packPattern(pat: CompiledPattern): PackedPattern {
  if (pat.kind == "include") {
    return pat.applyPrototype ? [0, pat.target, 1] : [0, pat.target];
  }
  const arr: unknown[] = [
    1,
    pat.regex,
    pat.scope.length > 0 ? pat.scope : 0,
    packCaptures(pat.captures),
    packAction(pat.action),
    pat.withPrototype,
  ];
  // Regex and prototype ids can be zero. Only the intervening fields use zero as a sentinel.
  if (pat.withPrototype == null) {
    arr.pop();
    while (arr.length > 2 && arr[arr.length - 1] === 0) arr.pop();
  }
  return arr as unknown as PackedPattern;
}

// Pattern ids are allocated in order of first use across all contexts.
// Odd negative codes introduce new ids. Even negative codes copy an existing run.
function packIds(ids: number[], next: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < ids.length;) {
    const start = ids[i];
    let count = 1;
    while (ids[i + count] == start + count) count++;
    if (start == next) {
      out.push(1 - count * 2);
    } else if (count >= 3) {
      out.push(-count * 2, start);
    } else {
      count = 1;
      out.push(start);
    }
    next = Math.max(next, start + count);
    i += count;
  }
  return out;
}

function packContext(ctx: CompiledContext, ids: number[]): PackedContext {
  const flags = ctx.metaIncludePrototype ? 1 : 0;
  const arr: unknown[] = [
    ctx.syntaxId,
    flags,
    ids,
    ctx.metaScope.length > 0 ? ctx.metaScope : 0,
    ctx.metaContentScope.length > 0 ? ctx.metaContentScope : 0,
    ctx.clearScopes ?? 0,
    ctx.name,
  ];
  // Always keep at least [syntaxId, flags, patterns]
  let end = arr.length;
  while (end > 3 && (arr[end - 1] === undefined || arr[end - 1] === 0)) {
    end--;
  }
  return arr.slice(0, end) as unknown as PackedContext;
}

function packLanguage(lang: CompiledLanguage): PackedLanguage {
  return [
    lang.id,
    lang.name,
    lang.scope,
    lang.path,
    lang.syntaxId,
    lang.rootContext,
    lang.rootScopes,
    lang.fileExtensions,
    lang.firstLineMatch,
    lang.hidden ? 1 : 0,
  ];
}

function packSelectorAst(node: SelectorAstNode): PackedSelectorAst {
  switch (node.kind) {
    case "path":
      return node.atoms;
    case "or":
      return [0, packSelectorAst(node.left), packSelectorAst(node.right)];
    case "and":
      return [1, packSelectorAst(node.left), packSelectorAst(node.right)];
    case "minus":
      return [2, packSelectorAst(node.left), packSelectorAst(node.right)];
    case "not":
      return [3, packSelectorAst(node.operand)];
  }
}

function serializeRegexLiteral(source: string, flags: string): string {
  // Use JS engine's ECMA-262 EscapeRegExpPattern via RegExp.prototype.toString().
  const literal = new RegExp(source, flags).toString();
  // Guard against unescaped Unicode line separators U+2028 / U+2029 in older parsers.
  return literal.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

// Share repeated Unicode classes as JS string constants. A fragment is only
// a substring, so nested or escaped brackets need no special parsing.
const FRAGMENT = /\[[^\]\n]{8,}\]|\\p\{\w+\}/g;

function regexDictionary(regexes: readonly CompiledRegex[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const re of regexes) {
    for (const part of re.source.match(FRAGMENT) ?? []) {
      counts.set(part, (counts.get(part) ?? 0) + 1);
    }
  }
  const dictionary = new Map<string, string>();
  for (const [part, count] of counts) {
    if (count > 2 && (count - 1) * (part.length - 5) > 100) {
      dictionary.set(part, `r${dictionary.size}`);
    }
  }
  return dictionary;
}

function emitRegexEntry(r: CompiledRegex, dictionary: Map<string, string>): string {
  const chunks: string[] = [];
  let pos = 0;
  for (const match of r.source.matchAll(FRAGMENT)) {
    const name = dictionary.get(match[0]);
    if (!name) continue;
    if (pos < match.index) chunks.push(JSON.stringify(r.source.slice(pos, match.index)));
    chunks.push(name);
    pos = match.index + match[0].length;
  }
  if (pos < r.source.length || !chunks.length) chunks.push(JSON.stringify(r.source.slice(pos)));
  const source = chunks.length == 1 ? chunks[0] : `[${chunks.join(",")}].join("")`;
  const tuple = [source, JSON.stringify(r.flags)];
  if (r.options || r.anchoredAtLineStart) tuple.push(JSON.stringify(r.options ?? null));
  if (r.anchoredAtLineStart) tuple.push("1");
  return `[${tuple.join(",")}]`;
}

function emitSymbolRule(rule: CompiledSymbolRule): string {
  const parts: string[] = [
    JSON.stringify(rule.selectorRaw),
    JSON.stringify(packSelectorAst(rule.selectorAst)),
  ];
  const hasTransforms = rule.transformations != null && rule.transformations.length > 0;
  if (rule.kind != null || hasTransforms) {
    parts.push(rule.kind != null ? JSON.stringify(rule.kind) : "0");
  }
  if (hasTransforms) {
    const trParts = rule.transformations!.map(
      (t) => `[${serializeRegexLiteral(t.source, t.flags)},${JSON.stringify(t.replacement)}]`,
    );
    parts.push(`[${trParts.join(",")}]`);
  }
  return `[${parts.join(",")}]`;
}

function generateDts(runtimeImport: string, includeIndex: boolean): string {
  const lines = [
    `import type {`,
    `  CodeToHtmlOptions,`,
    `  CompiledLanguage,`,
    `  DocumentHighlightResult,`,
    ...(includeIndex
      ? [
          `  EngineExtractOptions,`,
          `  EngineSymbolIndex,`,
          `  ExtractCodeSymbolsOptions,`,
        ]
      : []),
    `  Highlighter,`,
    `  HighlightOptions,`,
    `  LanguageQuery,`,
    `  PackedEngineData,`,
    ...(includeIndex
      ? [`  ProjectIndexOptions,`, `  ProjectSymbolIndex,`, `  SymbolEntry,`]
      : []),
    `  SyntaxEngine,`,
    `  ThemedToken,`,
    `  Token,`,
    `} from ${JSON.stringify(runtimeImport)};`,
    ``,
    `export { editDocument, type LineEdit } from ${JSON.stringify(runtimeImport)};`,
    `export declare const data: PackedEngineData;`,
    `export declare const engine: SyntaxEngine;`,
    `export declare const languages: readonly CompiledLanguage[];`,
    `export declare function resolveLanguage(query: string | LanguageQuery): CompiledLanguage | undefined;`,
    `export declare function getHighlighter(query: string | LanguageQuery): Highlighter | undefined;`,
    `export declare function highlightDocument(lang: string | LanguageQuery, input: string | readonly string[], previous?: DocumentHighlightResult): DocumentHighlightResult;`,
    `export declare function tokenizeDocument(lang: string | LanguageQuery, input: string | readonly string[]): Token[][];`,
    `export declare function codeToHtml(code: string, options: CodeToHtmlOptions): string;`,
    `export declare function codeToAnsi(code: string, options: HighlightOptions): string;`,
    `export declare function codeToTokens(code: string, options: HighlightOptions): ThemedToken[][];`,
    ...(includeIndex
      ? [
          `export declare function extractSymbols(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];`,
          `export declare function createSymbolIndex(): EngineSymbolIndex;`,
          `export declare function extractSymbolsFromCode(code: string, options?: ExtractCodeSymbolsOptions): SymbolEntry[];`,
          `export declare function createProjectIndex(options?: ProjectIndexOptions): ProjectSymbolIndex;`,
          `export declare function indexFiles(files: Readonly<Record<string, string>>, options?: ProjectIndexOptions): ProjectSymbolIndex;`,
        ]
      : []),
    `export default engine;`,
    ``,
  ];
  return lines.join("\n");
}

// Emit a precompiled highlighting/indexing engine module (`esm` or `json`).
export function emitEngineModule(
  engine: CompiledEngine,
  options: EmitEngineOptions = {},
): EmittedEngine {
  const format = options.format ?? "esm";
  const features = new Set<EngineFeature>(options.features ?? ["highlight", "index"]);
  const includeIndex = features.has("index");
  const pretty = options.pretty ?? false;

  if (format == "json") {
    const jsonPayload: CompiledEngine = includeIndex
      ? engine
      : { ...engine, symbolRules: undefined };
    return {
      code: JSON.stringify(jsonPayload, null, pretty ? 2 : undefined),
    };
  }

  const runtimeImport = options.runtimeImport ?? "@hyrious/sublime-syntax/core";
  const patterns: PackedPattern[] = [];
  const ids = new Map<string, number>();
  function patternId(pattern: CompiledPattern): number {
    const packed = packPattern(pattern);
    const key = JSON.stringify(packed);
    let id = ids.get(key);
    if (id == null) {
      id = patterns.length;
      patterns.push(packed);
      ids.set(key, id);
    }
    return id;
  }
  const packedContexts = engine.contexts.map((ctx) => {
    const next = patterns.length;
    return packContext(ctx, packIds(ctx.patterns.map(patternId), next));
  });
  const packedLanguages = engine.languages.map(packLanguage);
  const dictionary = regexDictionary(engine.regexes);
  const regexLiterals = engine.regexes.map((r) => emitRegexEntry(r, dictionary));

  const nl = pretty ? "\n" : "";
  const sp = pretty ? "  " : "";

  const fields: string[] = [
    `v:3`,
    `s:${JSON.stringify(engine.scopes)}`,
    `r:[${regexLiterals.join(",")}]`,
    `p:${JSON.stringify(engine.prototypes)}`,
    `sr:${JSON.stringify(engine.syntaxRootScopes)}`,
    `m:${JSON.stringify(patterns)}`,
    `c:${JSON.stringify(packedContexts)}`,
    `l:${JSON.stringify(packedLanguages)}`,
  ];

  if (options.optionalContexts) {
    fields.push(`optional:${JSON.stringify(options.optionalContexts)}`);
  }
  if (engine.syntaxVersions != null) {
    fields.push(`sv:${JSON.stringify(engine.syntaxVersions)}`);
  }
  if (includeIndex && engine.symbolRules != null && engine.symbolRules.length > 0) {
    fields.push(`srul:[${engine.symbolRules.map(emitSymbolRule).join(",")}]`);
  }
  if (engine.flattened) {
    fields.push(`f:1`);
  }

  const dataExpr = `{${nl}${fields.map((f) => `${sp}${f}`).join(`,${nl}`)}${nl}}`;

  const coreImports = [
    `createEngine`,
    `editDocument`,
    ...(includeIndex
      ? [`createProjectIndexFor`, `extractSymbolsFromCodeFor`, `indexFilesFor`]
      : []),
    `renderCodeToAnsi`,
    `renderCodeToHtml`,
    `renderCodeToTokens`,
  ];

  const lines = [
    `// Generated by @hyrious/sublime-syntax compiler`,
    `import { ${coreImports.join(", ")} } from ${JSON.stringify(runtimeImport)};`,
    `export { editDocument };`,
    ``,
    ...Array.from(dictionary, ([part, name]) => `const ${name} = ${JSON.stringify(part)};`),
    `export const data = ${dataExpr};`,
    ``,
    `export const engine = createEngine(data);`,
    `export const languages = engine.languages;`,
    `export const resolveLanguage = engine.resolveLanguage;`,
    `export const getHighlighter = engine.getHighlighter;`,
    `export const highlightDocument = engine.highlightDocument;`,
    `export const tokenizeDocument = engine.tokenizeDocument;`,
    `export const codeToHtml = (code, options) => renderCodeToHtml(options.engine ?? engine, code, options);`,
    `export const codeToAnsi = (code, options) => renderCodeToAnsi(options.engine ?? engine, code, options);`,
    `export const codeToTokens = (code, options) => renderCodeToTokens(options.engine ?? engine, code, options);`,
    ...(includeIndex
      ? [
          `export const extractSymbols = engine.extractSymbols;`,
          `export const createSymbolIndex = engine.createSymbolIndex;`,
          `export const extractSymbolsFromCode = (code, options) => extractSymbolsFromCodeFor(engine, code, options);`,
          `export const createProjectIndex = (options) => createProjectIndexFor(engine, options);`,
          `export const indexFiles = (files, options) => indexFilesFor(engine, files, options);`,
        ]
      : []),
    `export default engine;`,
    ``,
  ];

  return {
    code: lines.join("\n"),
    dts: options.emitDts ? generateDts(runtimeImport, includeIndex) : undefined,
  };
}
