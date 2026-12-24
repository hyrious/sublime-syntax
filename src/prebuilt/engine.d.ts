import type {
  CodeToHtmlOptions,
  CompiledLanguage,
  DocumentHighlightResult,
  EngineExtractOptions,
  EngineSymbolIndex,
  ExtractCodeSymbolsOptions,
  Highlighter,
  HighlightOptions,
  LanguageQuery,
  PackedEngineData,
  ProjectIndexOptions,
  ProjectSymbolIndex,
  SymbolEntry,
  SyntaxEngine,
  ThemedToken,
  Token,
} from "../core.ts";

export { editDocument, type LineEdit } from "../core.ts";
export declare const data: PackedEngineData;
export declare const engine: SyntaxEngine;
export declare const languages: readonly CompiledLanguage[];
export declare function resolveLanguage(query: string | LanguageQuery): CompiledLanguage | undefined;
export declare function getHighlighter(query: string | LanguageQuery): Highlighter | undefined;
export declare function highlightDocument(lang: string | LanguageQuery, input: string | readonly string[], previous?: DocumentHighlightResult): DocumentHighlightResult;
export declare function tokenizeDocument(lang: string | LanguageQuery, input: string | readonly string[]): Token[][];
export declare function codeToHtml(code: string, options: CodeToHtmlOptions): string;
export declare function codeToAnsi(code: string, options: HighlightOptions): string;
export declare function codeToTokens(code: string, options: HighlightOptions): ThemedToken[][];
export declare function extractSymbols(file: string, content: string, options?: EngineExtractOptions): SymbolEntry[];
export declare function createSymbolIndex(): EngineSymbolIndex;
export declare function extractSymbolsFromCode(code: string, options?: ExtractCodeSymbolsOptions): SymbolEntry[];
export declare function createProjectIndex(options?: ProjectIndexOptions): ProjectSymbolIndex;
export declare function indexFiles(files: Readonly<Record<string, string>>, options?: ProjectIndexOptions): ProjectSymbolIndex;
export default engine;
