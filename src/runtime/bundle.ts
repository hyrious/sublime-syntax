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
  SelectorAstNode,
} from "../ir.ts";
import {
  createSymbolIndex as createRawSymbolIndex,
  extractSymbols as rawExtractSymbols,
  type IndexFileOptions,
  type SymbolEntry,
  type SymbolIndex,
  type SymbolIndexStats,
  type SymbolRule,
  type SymbolTransformation,
} from "../indexer/index.ts";
import { createSelectorFromAst } from "../selector/eval.ts";
import {
  buildSharedRuntimeResources,
  RuntimeHighlighter,
  type DocumentHighlightResult,
  type Highlighter,
  type LineEdit,
  type SharedRuntimeResources,
  type Token,
} from "./engine.ts";
import type { PackedRegex, RuntimeRegexEntry } from "./regex.ts";

// Compact packed tuple types emitted by AOT ESM codegen.
export type PackedCapture = readonly [number, readonly ScopeId[]];

export type PackedAction =
  | readonly [0, number] // pop
  | readonly [1, readonly ContextId[], number?] // push
  | readonly [2, readonly ContextId[], number?] // set
  | readonly [3, ContextId, readonly ScopeId[], number, (readonly PackedCapture[] | 0)?, number?] // embed
  | readonly [4, string, readonly ContextId[], number?] // branch
  | readonly [5, string]; // fail

export type PackedPattern =
  | readonly [0, ContextId, (0 | 1)?] // include
  | readonly [
      1,
      number,
      (readonly ScopeId[] | 0)?,
      (readonly PackedCapture[] | 0)?,
      (PackedAction | 0)?,
      ContextId?,
    ]; // match

export type PackedContext = readonly [
  number, // syntaxId
  number, // flags (bit 0: metaIncludePrototype)
  readonly number[], // pattern ids and runs (see packIds)
  (readonly ScopeId[] | 0)?, // metaScope
  (readonly ScopeId[] | 0)?, // metaContentScope
  (number | "all" | 0)?, // clearScopes
  string?, // name
];

export type PackedLanguage = readonly [
  string, // id
  string, // name
  string, // scope
  string, // path
  number, // syntaxId
  ContextId, // rootContext
  readonly ScopeId[], // rootScopes
  readonly string[], // fileExtensions
  number, // firstLineMatch
  0 | 1, // hidden
];

export type PackedSelectorAst =
  | readonly string[] // path atoms
  | readonly [0 | 1 | 2, PackedSelectorAst, PackedSelectorAst] // or | and | minus
  | readonly [3, PackedSelectorAst]; // not

export type PackedTransformation = readonly [RegExp | readonly [string, string], string];

export type PackedSymbolRule = readonly [
  string, // selectorRaw
  PackedSelectorAst,
  (string | 0)?, // kind
  (readonly PackedTransformation[])?,
];

export interface PackedEngineData {
  readonly v: 3;
  readonly m: readonly PackedPattern[];
  readonly s: readonly string[];
  readonly r: readonly PackedRegex[];
  readonly p: readonly number[];
  readonly sr: readonly (readonly ScopeId[])[];
  readonly sv?: readonly number[];
  readonly c: readonly PackedContext[];
  readonly optional?: Readonly<Record<number, string>>;
  readonly l: readonly PackedLanguage[];
  readonly srul?: readonly PackedSymbolRule[];
  readonly f?: 1;
}

export interface LanguageQuery {
  readonly lang?: string;
  readonly filename?: string;
  readonly scope?: string;
  readonly firstLine?: string;
}

export interface EngineExtractOptions extends IndexFileOptions {
  readonly lang?: string | LanguageQuery;
  readonly rules?: readonly SymbolRule[];
}

export interface EngineSymbolIndex {
  editFile(file: string, edit: LineEdit): SymbolEntry[];
  indexFile(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
  document(file: string): DocumentHighlightResult | undefined;
  removeFile(file: string): void;
  lookup(symbol: string): readonly SymbolEntry[];
  recordSelection(symbol: string): void;
  search(query: string, limit?: number): readonly SymbolEntry[];
  stats(): SymbolIndexStats;
}

export interface SyntaxEngine {
  readonly languages: readonly CompiledLanguage[];
  readonly scopes: readonly string[];
  readonly symbolRules: readonly SymbolRule[];
  resolveLanguage(query: string | LanguageQuery): CompiledLanguage | undefined;
  getHighlighter(query: string | LanguageQuery): Highlighter | undefined;
  highlightDocument(
    lang: string | LanguageQuery,
    input: string | readonly string[],
    previous?: DocumentHighlightResult,
  ): DocumentHighlightResult;
  tokenizeDocument(lang: string | LanguageQuery, input: string | readonly string[]): Token[][];
  extractSymbols(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
  createSymbolIndex(): EngineSymbolIndex;
}

function unpackCaptures(
  raw: readonly PackedCapture[] | 0 | undefined,
): CompiledCapture[] | undefined {
  if (raw == null || raw === 0 || raw.length == 0) return undefined;
  const out: CompiledCapture[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = { group: raw[i][0], scopes: raw[i][1] };
  }
  return out;
}

function unpackAction(raw: PackedAction | 0 | undefined): CompiledAction | undefined {
  if (raw == null || raw === 0) return undefined;
  switch (raw[0]) {
    case 0:
      return { kind: "pop", count: raw[1] };
    case 1:
      return { kind: "push", targets: raw[1], pop: raw[2] ?? 0 };
    case 2:
      return { kind: "set", targets: raw[1], pop: raw[2] ?? 0 };
    case 3:
      return {
        kind: "embed",
        target: raw[1],
        embedScope: raw[2],
        escape: raw[3],
        escapeCaptures: unpackCaptures(raw[4]),
        pop: raw[5] ?? 0,
      };
    case 4:
      return {
        kind: "branch",
        branchPoint: raw[1],
        alternatives: raw[2],
        pop: raw[3] ?? 0,
      };
    case 5:
      return { kind: "fail", branchPoint: raw[1] };
  }
}

function unpackPattern(raw: PackedPattern): CompiledPattern {
  if (raw[0] == 0) {
    return {
      kind: "include",
      target: raw[1],
      applyPrototype: raw[2] === 1,
    };
  }
  const scopes = raw[2];
  return {
    kind: "match",
    regex: raw[1],
    scope: scopes == null || scopes === 0 ? [] : scopes,
    captures: unpackCaptures(raw[3]),
    action: unpackAction(raw[4]),
    withPrototype: raw[5],
  };
}

function unpackSelectorAst(raw: PackedSelectorAst): SelectorAstNode {
  if (typeof raw[0] === "string") {
    return { kind: "path", atoms: raw as readonly string[] };
  }
  const tag = raw[0];
  if (tag === 3) {
    return { kind: "not", operand: unpackSelectorAst(raw[1] as PackedSelectorAst) };
  }
  const kind = tag === 0 ? "or" : tag === 1 ? "and" : "minus";
  return {
    kind,
    left: unpackSelectorAst(raw[1] as PackedSelectorAst),
    right: unpackSelectorAst(raw[2] as PackedSelectorAst),
  };
}

function hydratePackedRules(packed?: readonly PackedSymbolRule[]): SymbolRule[] {
  if (packed == null || packed.length == 0) return [];
  const rules: SymbolRule[] = new Array(packed.length);
  for (let i = 0; i < packed.length; i++) {
    const [raw, ast, kind, transforms] = packed[i];
    let hydratedTransforms: SymbolTransformation[] | undefined = undefined;
    if (transforms != null && transforms.length > 0) {
      hydratedTransforms = transforms.map(([re, replacement]) => ({
        pattern: re instanceof RegExp ? re : new RegExp(re[0], re[1]),
        replacement,
      }));
    }
    rules[i] = {
      selector: createSelectorFromAst(raw, unpackSelectorAst(ast)),
      kind: kind === 0 || kind == null ? undefined : kind,
      transformations: hydratedTransforms,
    };
  }
  return rules;
}

function hydrateCompiledRules(compiled?: readonly CompiledSymbolRule[]): SymbolRule[] {
  if (compiled == null || compiled.length == 0) return [];
  return compiled.map((r) => ({
    selector: createSelectorFromAst(r.selectorRaw, r.selectorAst),
    kind: r.kind,
    transformations: r.transformations?.map((t) => ({
      pattern: new RegExp(t.source, t.flags),
      replacement: t.replacement,
    })),
  }));
}

function isPackedData(input: CompiledEngine | PackedEngineData): input is PackedEngineData {
  return "v" in input && "c" in input && "l" in input;
}

function toLines(input: string | readonly string[]): readonly string[] {
  if (typeof input !== "string") return input;
  const rawLines = input.split("\n");
  const out: string[] = new Array(rawLines.length);
  for (let i = 0; i < rawLines.length; i++) {
    out[i] = i < rawLines.length - 1 ? rawLines[i] + "\n" : rawLines[i];
  }
  return out;
}

function extractFirstLine(content: string): string {
  const nl = content.indexOf("\n");
  return nl == -1 ? content : content.slice(0, nl);
}

export interface ExtractCodeSymbolsOptions extends IndexFileOptions {
  readonly lang?: string | LanguageQuery;
  readonly filename?: string;
  readonly rules?: readonly SymbolRule[];
}

export interface ProjectIndexOptions {
  readonly rules?: readonly SymbolRule[];
}

export interface ProjectSymbolIndex {
  edit(file: string, edit: LineEdit): SymbolEntry[];
  add(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
  addFiles(files: Readonly<Record<string, string>>, options?: EngineExtractOptions): SymbolEntry[];
  document(file: string): DocumentHighlightResult | undefined;
  remove(file: string): void;
  lookup(symbol: string): readonly SymbolEntry[];
  recordSelection(symbol: string): void;
  search(query: string, limit?: number): readonly SymbolEntry[];
  stats(): SymbolIndexStats;
}

export function extractSymbolsFromCodeFor(
  engine: SyntaxEngine,
  code: string,
  options: ExtractCodeSymbolsOptions = {},
): SymbolEntry[] {
  const file =
    options.filename ?? (typeof options.lang === "string" ? `snippet.${options.lang}` : "snippet");
  return engine.extractSymbols(file, code, {
    lang: options.lang,
    rules: options.rules,
    maxLineLength: options.maxLineLength,
  });
}

export function createProjectIndexFor(
  engine: SyntaxEngine,
  options: ProjectIndexOptions = {},
): ProjectSymbolIndex {
  const inner = engine.createSymbolIndex();
  const defaultRules = options.rules;

  const mergeOpts = (opts?: EngineExtractOptions): EngineExtractOptions | undefined => {
    if (defaultRules == null) return opts;
    return { ...opts, rules: opts?.rules ?? defaultRules };
  };

  return {
    add(file: string, content: string, opts?: EngineExtractOptions): SymbolEntry[] {
      return inner.indexFile(file, content, mergeOpts(opts));
    },
    addFiles(files: Readonly<Record<string, string>>, opts?: EngineExtractOptions): SymbolEntry[] {
      const all: SymbolEntry[] = [];
      const bulk = { incremental: false, ...mergeOpts(opts) };
      for (const [file, content] of Object.entries(files)) {
        all.push(...inner.indexFile(file, content, bulk));
      }
      return all;
    },
    edit: (file, edit) => inner.editFile(file, edit),
    document: (file) => inner.document(file),
    remove(file: string): void {
      inner.removeFile(file);
    },
    lookup: (symbol) => inner.lookup(symbol),
    recordSelection: (symbol) => inner.recordSelection(symbol),
    search: (query, limit) => inner.search(query, limit),
    stats: () => inner.stats(),
  };
}

export function indexFilesFor(
  engine: SyntaxEngine,
  files: Readonly<Record<string, string>>,
  options?: ProjectIndexOptions,
): ProjectSymbolIndex {
  const index = createProjectIndexFor(engine, options);
  index.addFiles(files);
  return index;
}

export function createEngine(input: CompiledEngine | PackedEngineData): SyntaxEngine {
  let scopes: readonly string[];
  let contexts: CompiledContext[];
  let regexes: readonly RuntimeRegexEntry[];
  let prototypes: readonly number[];
  let syntaxRootScopes: readonly (readonly ScopeId[])[];
  let syntaxVersions: readonly number[] | undefined;
  let languages: CompiledLanguage[];
  let symbolRules: SymbolRule[];
  let flattened: boolean;

  if (isPackedData(input)) {
    scopes = input.s;
    regexes = input.r;
    prototypes = input.p;
    syntaxRootScopes = input.sr;
    syntaxVersions = input.sv;
    flattened = input.f === 1;
    const patterns = input.m.map(unpackPattern);
    let next = 0;
    contexts = input.c.map((pc, id) => {
      const ids = pc[2];
      const list: CompiledPattern[] = [];
      for (let i = 0; i < ids.length; i++) {
        const code = ids[i];
        if (code >= 0) {
          list.push(patterns[code]);
        } else {
          const start = code & 1 ? next : ids[++i];
          const end = start + Math.ceil(-code / 2);
          for (let j = start; j < end; j++) list.push(patterns[j]);
          next = Math.max(next, end);
        }
      }
      const ms = pc[3];
      const mcs = pc[4];
      const cs = pc[5];
      return {
        id,
        syntaxId: pc[0],
        name: pc[6],
        metaScope: ms == null || ms === 0 ? [] : (ms as ScopeId[]),
        metaContentScope: mcs == null || mcs === 0 ? [] : (mcs as ScopeId[]),
        metaIncludePrototype: (pc[1] & 1) === 1,
        clearScopes: cs == null || cs === 0 ? undefined : cs,
        patterns: list,
      };
    });
    languages = input.l.map((pl) => ({
      id: pl[0],
      name: pl[1],
      scope: pl[2],
      path: pl[3],
      syntaxId: pl[4],
      rootContext: pl[5],
      rootScopes: pl[6],
      fileExtensions: pl[7],
      firstLineMatch: pl[8],
      hidden: pl[9] === 1,
    }));
    symbolRules = hydratePackedRules(input.srul);
  } else {
    scopes = input.scopes;
    contexts = input.contexts as CompiledContext[];
    regexes = input.regexes;
    prototypes = input.prototypes;
    syntaxRootScopes = input.syntaxRootScopes;
    syntaxVersions = input.syntaxVersions;
    languages = input.languages as CompiledLanguage[];
    symbolRules = hydrateCompiledRules(input.symbolRules);
    flattened = Boolean(input.flattened);
  }

  // Build shared lookup indexes for O(1) language routing.
  const byId = new Map<string, CompiledLanguage>();
  const byName = new Map<string, CompiledLanguage>();
  const byScope = new Map<string, CompiledLanguage>();
  const byExt = new Map<string, CompiledLanguage>();
  const firstLineCandidates: CompiledLanguage[] = [];

  for (let i = 0; i < languages.length; i++) {
    const lang = languages[i];
    byId.set(lang.id.toLowerCase(), lang);
    byName.set(lang.name.toLowerCase(), lang);
    if (lang.scope && (!byScope.has(lang.scope) || (byScope.get(lang.scope)!.hidden && !lang.hidden))) {
      byScope.set(lang.scope, lang);
    }
    if (!lang.hidden) {
      for (let j = 0; j < lang.fileExtensions.length; j++) {
        const ext = lang.fileExtensions[j].toLowerCase();
        if (!byExt.has(ext) || lang.id == ext) {
          byExt.set(ext, lang);
        }
      }
      if (lang.firstLineMatch >= 0) {
        firstLineCandidates.push(lang);
      }
    }
  }

  let shared: SharedRuntimeResources | null = null;
  function getShared(): SharedRuntimeResources {
    if (shared == null) {
      shared = buildSharedRuntimeResources(contexts, prototypes, regexes, flattened);
    }
    return shared;
  }

  const highlighterCache = new Map<string, Highlighter>();

  function matchByFilename(filename: string): CompiledLanguage | undefined {
    const slash = Math.max(filename.lastIndexOf("/"), filename.lastIndexOf("\\"));
    const base = (slash == -1 ? filename : filename.slice(slash + 1)).toLowerCase();

    // Check exact filename match (e.g. `Makefile`, `Dockerfile`).
    const exact = byExt.get(base);
    if (exact != null) return exact;

    // Check compound extensions from longest to shortest (e.g. `d.ts` before `ts`).
    let dot = base.indexOf(".");
    while (dot != -1 && dot + 1 < base.length) {
      const ext = base.slice(dot + 1);
      const found = byExt.get(ext);
      if (found != null) return found;
      dot = base.indexOf(".", dot + 1);
    }
    return undefined;
  }

  function resolveLanguage(query: string | LanguageQuery): CompiledLanguage | undefined {
    if (typeof query === "string") {
      const key = query.trim();
      if (!key) return undefined;
      const lower = key.toLowerCase();
      return (
        byId.get(lower) ??
        byName.get(lower) ??
        byScope.get(key) ??
        byExt.get(lower.startsWith(".") ? lower.slice(1) : lower) ??
        matchByFilename(key)
      );
    }

    if (query.lang) {
      const found = resolveLanguage(query.lang);
      if (found != null) return found;
    }
    if (query.scope) {
      const found = byScope.get(query.scope);
      if (found != null) return found;
    }
    if (query.filename) {
      const found = matchByFilename(query.filename);
      if (found != null) return found;
    }
    if (query.firstLine && firstLineCandidates.length > 0) {
      const runner = getShared().runner;
      for (let i = 0; i < firstLineCandidates.length; i++) {
        const lang = firstLineCandidates[i];
        if (runner.test(lang.firstLineMatch, query.firstLine)) {
          return lang;
        }
      }
    }
    return undefined;
  }

  function getHighlighter(query: string | LanguageQuery): Highlighter | undefined {
    const lang = resolveLanguage(query);
    if (lang == null) return undefined;

    let hl = highlighterCache.get(lang.id);
    if (hl == null) {
      const ir: CompiledHighlighter = {
        formatVersion: 1,
        syntaxVersion: 2,
        rootContext: lang.rootContext,
        rootScopes: lang.rootScopes,
        scopes,
        contexts,
        regexes: [],
        prototypes,
        syntaxRootScopes,
        syntaxVersions,
        flattened,
      };
      hl = new RuntimeHighlighter(ir, getShared());
      highlighterCache.set(lang.id, hl);
    }
    return hl;
  }

  function requireHighlighter(lang: string | LanguageQuery): Highlighter {
    const hl = getHighlighter(lang);
    if (hl == null) {
      const desc = typeof lang === "string" ? lang : JSON.stringify(lang);
      throw new Error(`No compiled language matched ${desc}`);
    }
    return hl;
  }

  function highlightDocument(
    lang: string | LanguageQuery,
    input: string | readonly string[],
    previous?: DocumentHighlightResult,
  ): DocumentHighlightResult {
    return requireHighlighter(lang).highlightDocument(toLines(input), previous);
  }

  function tokenizeDocument(
    lang: string | LanguageQuery,
    input: string | readonly string[],
  ): Token[][] {
    return requireHighlighter(lang).tokenizeDocument(toLines(input));
  }

  function extractSymbolsForFile(
    file: string,
    content: string,
    options: EngineExtractOptions = {},
  ): SymbolEntry[] {
    const query: string | LanguageQuery =
      options.lang ?? { filename: file, firstLine: extractFirstLine(content) };
    const hl = getHighlighter(query);
    if (hl == null) return [];
    const rules = options.rules ?? symbolRules;
    if (rules.length == 0) return [];
    return rawExtractSymbols(file, content, hl, rules, options);
  }

  function createSymbolIndex(): EngineSymbolIndex {
    const inner: SymbolIndex = createRawSymbolIndex();
    return {
      indexFile(file: string, content: string, options: EngineExtractOptions = {}): SymbolEntry[] {
        const query: string | LanguageQuery =
          options.lang ?? { filename: file, firstLine: extractFirstLine(content) };
        const hl = getHighlighter(query);
        const rules = options.rules ?? symbolRules;
        if (hl == null) {
          inner.removeFile(file);
          return [];
        }
        return inner.indexFile(file, content, hl, rules, options);
      },
      editFile: (file, edit) => inner.editFile(file, edit),
      document: (file) => inner.document(file),
      removeFile: (file) => inner.removeFile(file),
      lookup: (symbol) => inner.lookup(symbol),
      recordSelection: (symbol) => inner.recordSelection(symbol),
      search: (query, limit) => inner.search(query, limit),
      stats: () => inner.stats(),
    };
  }

  return {
    languages,
    scopes,
    symbolRules,
    resolveLanguage,
    getHighlighter,
    highlightDocument,
    tokenizeDocument,
    extractSymbols: extractSymbolsForFile,
    createSymbolIndex,
  };
}
