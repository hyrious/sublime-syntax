// Batteries-included prebuilt entrypoint (`@hyrious/sublime-syntax/prebuilt`).
// Bundles 23 precompiled official SublimeHQ core languages + Mariana theme + Shiki-like & indexer APIs.

export {
  createSymbolIndex,
  data,
  default,
  engine,
  extractSymbols,
  getHighlighter,
  highlightDocument,
  languages,
  resolveLanguage,
  tokenizeDocument,
} from "./engine.js";
export {
  codeToAnsi,
  codeToHtml,
  codeToTokens,
  createProjectIndex,
  extractSymbolsFromCode,
  getDefaultEngine,
  indexFiles,
  type ExtractCodeSymbolsOptions,
  type ProjectIndexOptions,
  type ProjectSymbolIndex,
} from "../highlevel.ts";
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
export type {
  CodeToHtmlOptions,
  HighlightOptions,
  ThemedToken,
} from "../render/index.ts";
