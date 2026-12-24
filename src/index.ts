// Default batteries-included entrypoint (`@hyrious/sublime-syntax`).
// Ships 28 precompiled official SublimeHQ core languages + Mariana theme + Shiki-like & indexer APIs.
// Zero compiler dependencies at runtime. For custom/minimal bundles, see `@hyrious/sublime-syntax/core`
// and `@hyrious/sublime-syntax/compiler`.

export {
  codeToAnsi,
  codeToHtml,
  codeToTokens,
  createProjectIndex,
  createSymbolIndex,
  data,
  default,
  engine,
  extractSymbols,
  extractSymbolsFromCode,
  getHighlighter,
  highlightDocument,
  indexFiles,
  languages,
  resolveLanguage,
  tokenizeDocument,
} from "./prebuilt/engine.js";
export {
  compileTheme,
  extendTheme,
  isCompiledTheme,
  type ColorScheme,
  type CompiledTheme,
  type ThemeInput,
  type ThemeMap,
  type ThemeMatch,
  type ThemeRule,
  type ThemeStyle,
} from "./theme/index.ts";
export { mariana } from "./theme/mariana.ts";
export type {
  CodeToHtmlOptions,
  HighlightOptions,
  ThemedToken,
} from "./render/index.ts";
export { editDocument, type LineEdit } from "./runtime/engine.ts";
export type {
  CompiledLanguage,
  DocumentHighlightResult,
  EngineExtractOptions,
  EngineSymbolIndex,
  ExtractCodeSymbolsOptions,
  Highlighter,
  LanguageQuery,
  ProjectIndexOptions,
  ProjectSymbolIndex,
  SymbolEntry,
  SymbolIndexStats,
  SymbolRule,
  SyntaxEngine,
  Token,
} from "./core.ts";
