// Zero-dependency slim runtime entrypoint (`@hyrious/sublime-syntax/runtime`).
// Consumes precompiled `CompiledEngine` or `PackedEngineData` modules emitted by the compiler.

export type * from "../ir.ts";
export {
  createEngine,
  type EngineExtractOptions,
  type EngineSymbolIndex,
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
  type SyntaxEngine,
} from "./bundle.ts";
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
} from "./engine.ts";
export { RegexRunner, type RegexMatch, type RuntimeRegexEntry } from "./regex.ts";
export {
  createSelectorFromAst,
  evalSelectorScore,
  type ScopeSelector,
} from "../selector/eval.ts";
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
} from "../indexer/index.ts";
export {
  compileTheme,
  extendTheme,
  isCompiledTheme,
  type ColorScheme,
  type CompiledTheme,
  type ThemeInput,
  type ThemeMap,
  type ThemeRule,
  type ThemeStyle,
} from "../theme/index.ts";
export { mariana } from "../theme/mariana.ts";
export {
  renderCodeToAnsi,
  renderCodeToHtml,
  renderCodeToTokens,
  type CodeToHtmlOptions,
  type HighlightOptions,
  type ThemedToken,
} from "../render/index.ts";
