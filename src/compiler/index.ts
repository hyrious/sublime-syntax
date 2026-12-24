export {
  emitEngineModule,
  type EmittedEngine,
  type EmitEngineOptions,
  type EngineFeature,
} from "./codegen.ts";
export {
  compileEngine,
  compileSyntax,
  type CompileEngineOptions,
  type CompileSyntaxOptions,
  type SymbolRuleInput,
} from "./linker.ts";
export {
  loadRawSyntax,
  type RawContextItem,
  type RawContextRef,
  type RawContextTarget,
  type RawSyntax,
} from "./loader.ts";
export { optimizeEngine, type OptimizeEngineOptions } from "./optimize.ts";
export { RegexPool, type RegexTranspileOptions } from "./regex.ts";
export {
  compileTmPreferences,
  parseSymbolTransformations,
  parseSymbolTransformationSpecs,
  parseTmPreferences,
} from "../indexer/preferences.ts";
export { selectLanguages } from "./subset.ts";
export { compileColorScheme } from "./color-scheme.ts";
