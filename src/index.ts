export * from "./ir.ts";
export { compileSyntax, type CompileSyntaxOptions } from "./compiler/linker.ts";
export {
  loadRawSyntax,
  type RawContextItem,
  type RawContextRef,
  type RawContextTarget,
  type RawSyntax,
} from "./compiler/loader.ts";
export { RegexPool, type RegexTranspileOptions } from "./compiler/regex.ts";
export {
  applyScopeEvents,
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
  type Token,
  type TokenizeLineResult,
} from "./runtime/engine.ts";
export { RegexRunner, type RegexMatch } from "./runtime/regex.ts";
export {
  CompiledScopeSelector,
  parseSelector,
  type ScopeSelector,
} from "./selector/index.ts";
export {
  createSymbolIndex,
  extractSymbols,
  fuzzyMatchScore,
  MemorySymbolIndex,
  parseSymbolTransformations,
  parseTmPreferences,
  type IndexFileOptions,
  type SymbolEntry,
  type SymbolIndex,
  type SymbolIndexStats,
  type SymbolRule,
  type SymbolTransformation,
} from "./indexer/index.ts";
