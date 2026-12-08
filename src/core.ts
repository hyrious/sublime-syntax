// Zero-dependency slim core entrypoint (`@hyrious/sublime-syntax/core`).
// Includes the runtime state machine, multi-language engine loader, theme/HTML/ANSI renderers,
// scope selector, and symbol indexer — zero external deps, no prebuilt languages.

export type * from "./ir.ts";
export {
  createEngine,
  createProjectIndexFor,
  extractSymbolsFromCodeFor,
  indexFilesFor,
  type EngineExtractOptions,
  type EngineSymbolIndex,
  type ExtractCodeSymbolsOptions,
  type LanguageQuery,
  type PackedAction,
  type PackedCapture,
  type PackedContext,
  type PackedEngineData,
  type PackedLanguage,
  type PackedPattern,
  type PackedSelectorAst,
  type PackedSymbolRule,
  type PackedTransformation,
  type ProjectIndexOptions,
  type ProjectSymbolIndex,
  type SyntaxEngine,
} from "./runtime/bundle.ts";
export {
  applyScopeEvents,
  buildSharedRuntimeResources,
  createHighlighter,
  RuntimeHighlighter,
  type BranchPoint,
  type ContextFrame,
  type DocumentHighlightResult,
  type EmbedEscape,
  type Highlighter,
  type HighlightLineResult,
  type LineHighlightEntry,
  type ParserState,
  type PositionInspection,
  type ResumeContext,
  type RewindRequest,
  type SharedRuntimeResources,
  type Token,
  type TokenizeLineResult,
} from "./runtime/engine.ts";
export { RegexRunner, type RegexMatch, type RuntimeRegexEntry } from "./runtime/regex.ts";
export {
  CompiledScopeSelector,
  createSelectorFromAst,
  evalSelectorScore,
  parseSelector,
  parseSelectorAst,
  type ScopeSelector,
} from "./selector/index.ts";
export {
  createSymbolIndex,
  extractSymbols,
  fuzzyMatchScore,
  MemorySymbolIndex,
  type IndexFileOptions,
  type SymbolEntry,
  type SymbolIndex,
  type SymbolIndexStats,
  type SymbolRule,
  type SymbolTransformation,
} from "./indexer/index.ts";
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
export {
  renderCodeToAnsi,
  renderCodeToHtml,
  renderCodeToTokens,
  type CodeToHtmlOptions,
  type HighlightOptions,
  type ThemedToken,
} from "./render/index.ts";
