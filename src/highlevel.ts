import type { IndexFileOptions, SymbolEntry, SymbolIndexStats, SymbolRule } from "./indexer/index.ts";
import { engine as defaultPrebuiltEngine } from "./prebuilt/engine.js";
import {
  renderCodeToAnsi,
  renderCodeToHtml,
  renderCodeToTokens,
  type CodeToHtmlOptions,
  type HighlightOptions,
  type ThemedToken,
} from "./render/index.ts";
import type { EngineExtractOptions, LanguageQuery, SyntaxEngine } from "./runtime/bundle.ts";

// Returns the precompiled default multi-language engine (official SublimeHQ core languages).
export function getDefaultEngine(): SyntaxEngine {
  return defaultPrebuiltEngine;
}

// Highlight `code` to HTML using the precompiled core engine (or a custom `options.engine`).
// Defaults to the built-in Mariana color scheme; supports custom `ColorScheme` or `selector -> className` map.
export function codeToHtml(code: string, options: CodeToHtmlOptions): string {
  const engine = options.engine ?? defaultPrebuiltEngine;
  return renderCodeToHtml(engine, code, options);
}

// Highlight `code` to 24-bit ANSI escape sequences for terminal output.
export function codeToAnsi(code: string, options: HighlightOptions): string {
  const engine = options.engine ?? defaultPrebuiltEngine;
  return renderCodeToAnsi(engine, code, options);
}

// Tokenize `code` with resolved theme styles on every token.
export function codeToTokens(code: string, options: HighlightOptions): ThemedToken[][] {
  const engine = options.engine ?? defaultPrebuiltEngine;
  return renderCodeToTokens(engine, code, options);
}

export interface ExtractCodeSymbolsOptions extends IndexFileOptions {
  readonly lang?: string | LanguageQuery;
  readonly filename?: string;
  readonly engine?: SyntaxEngine;
  readonly rules?: readonly SymbolRule[];
}

// One-liner symbol extraction for a single snippet or file using the precompiled core engine.
export function extractSymbolsFromCode(
  code: string,
  options: ExtractCodeSymbolsOptions = {},
): SymbolEntry[] {
  const engine = options.engine ?? defaultPrebuiltEngine;
  const file = options.filename ?? (typeof options.lang === "string" ? `snippet.${options.lang}` : "snippet");
  return engine.extractSymbols(file, code, {
    lang: options.lang,
    rules: options.rules,
    maxLineLength: options.maxLineLength,
  });
}

export interface ProjectIndexOptions {
  readonly engine?: SyntaxEngine;
  readonly rules?: readonly SymbolRule[];
}

export interface ProjectSymbolIndex {
  add(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
  addFiles(files: Readonly<Record<string, string>>, options?: EngineExtractOptions): SymbolEntry[];
  remove(file: string): void;
  lookup(symbol: string): readonly SymbolEntry[];
  recordSelection(symbol: string): void;
  search(query: string, limit?: number): readonly SymbolEntry[];
  stats(): SymbolIndexStats;
}

// Ergonomic multi-file symbol index powered by the precompiled engine (auto-routes languages by filename/firstLine).
export function createProjectIndex(options: ProjectIndexOptions = {}): ProjectSymbolIndex {
  const engine = options.engine ?? defaultPrebuiltEngine;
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
      for (const [file, content] of Object.entries(files)) {
        all.push(...inner.indexFile(file, content, mergeOpts(opts)));
      }
      return all;
    },
    remove(file: string): void {
      inner.removeFile(file);
    },
    lookup: (symbol) => inner.lookup(symbol),
    recordSelection: (symbol) => inner.recordSelection(symbol),
    search: (query, limit) => inner.search(query, limit),
    stats: () => inner.stats(),
  };
}

// One-liner: index a map of `{ [filename]: sourceCode }` and return a searchable `ProjectSymbolIndex`.
export function indexFiles(
  files: Readonly<Record<string, string>>,
  options?: ProjectIndexOptions,
): ProjectSymbolIndex {
  const index = createProjectIndex(options);
  index.addFiles(files);
  return index;
}
