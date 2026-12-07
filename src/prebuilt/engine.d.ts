import type {
  CompiledLanguage,
  DocumentHighlightResult,
  EngineExtractOptions,
  EngineSymbolIndex,
  Highlighter,
  LanguageQuery,
  PackedEngineData,
  SymbolEntry,
  SyntaxEngine,
  Token,
} from "../runtime/index.ts";

export declare const data: PackedEngineData;
export declare const engine: SyntaxEngine;
export declare const languages: readonly CompiledLanguage[];
export declare function resolveLanguage(query: string | LanguageQuery): CompiledLanguage | undefined;
export declare function getHighlighter(query: string | LanguageQuery): Highlighter | undefined;
export declare function highlightDocument(lang: string | LanguageQuery, input: string | readonly string[]): DocumentHighlightResult;
export declare function tokenizeDocument(lang: string | LanguageQuery, input: string | readonly string[]): Token[][];
export declare function extractSymbols(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
export declare function createSymbolIndex(): EngineSymbolIndex;
export default engine;
