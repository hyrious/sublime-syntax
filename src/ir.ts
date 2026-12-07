// Compact Intermediate Representation (IR) shared between compiler and runtime.
// Targets Sublime Text `.sublime-syntax` version 2 semantics.

export type ScopeId = number;
export type ContextId = number;
export type RegexId = number;
export type SyntaxId = number;

export interface CompiledCapture {
  readonly group: number;
  readonly scopes: readonly ScopeId[];
}

export interface CompiledHighlighter {
  readonly formatVersion: 1;
  readonly syntaxVersion: 2;
  readonly rootContext: ContextId;
  readonly rootScopes: readonly ScopeId[];
  readonly scopes: readonly string[];
  readonly contexts: readonly CompiledContext[];
  readonly regexes: readonly CompiledRegex[];
  // Maps syntaxId to its prototype contextId, or -1 if none.
  readonly prototypes: readonly number[];
  // Maps syntaxId to its top-level root scope IDs.
  readonly syntaxRootScopes: readonly (readonly ScopeId[])[];
  // Optional per-syntax version (1 or 2); omitted when all syntaxes are version 2.
  readonly syntaxVersions?: readonly number[];
  // True when all `include` patterns have already been flattened at compile time.
  readonly flattened?: boolean;
}

export type SelectorAstNode =
  | { readonly kind: "path"; readonly atoms: readonly string[] }
  | { readonly kind: "or" | "and" | "minus"; readonly left: SelectorAstNode; readonly right: SelectorAstNode }
  | { readonly kind: "not"; readonly operand: SelectorAstNode };

export interface CompiledSymbolTransformation {
  readonly source: string;
  readonly flags: string;
  readonly replacement: string;
}

export interface CompiledSymbolRule {
  readonly selectorRaw: string;
  readonly selectorAst: SelectorAstNode;
  readonly kind?: string;
  readonly transformations?: readonly CompiledSymbolTransformation[];
}

export interface CompiledLanguage {
  readonly id: string;
  readonly name: string;
  readonly scope: string;
  readonly path: string;
  readonly syntaxId: SyntaxId;
  readonly rootContext: ContextId;
  readonly rootScopes: readonly ScopeId[];
  readonly fileExtensions: readonly string[];
  // RegexId in `engine.regexes`, or -1 if no `first_line_match`.
  readonly firstLineMatch: RegexId;
  readonly hidden: boolean;
}

// Multi-language compiled engine IR sharing deduplicated scopes, contexts, and regexes.
export interface CompiledEngine {
  readonly formatVersion: 2;
  readonly syntaxVersion: 2;
  readonly scopes: readonly string[];
  readonly contexts: readonly CompiledContext[];
  readonly regexes: readonly CompiledRegex[];
  readonly prototypes: readonly number[];
  readonly syntaxRootScopes: readonly (readonly ScopeId[])[];
  readonly syntaxVersions?: readonly number[];
  readonly languages: readonly CompiledLanguage[];
  readonly symbolRules?: readonly CompiledSymbolRule[];
  readonly flattened?: boolean;
}

export interface CompiledContext {
  readonly id: ContextId;
  readonly syntaxId: SyntaxId;
  readonly name: string | undefined;
  readonly metaScope: ScopeId[];
  readonly metaContentScope: ScopeId[];
  metaIncludePrototype: boolean;
  clearScopes: number | "all" | undefined;
  patterns: CompiledPattern[];
}

export interface IncludePattern {
  readonly kind: "include";
  readonly target: ContextId;
  readonly applyPrototype: boolean;
}

export interface MatchPattern {
  readonly kind: "match";
  readonly regex: RegexId;
  readonly scope: readonly ScopeId[];
  readonly captures: readonly CompiledCapture[] | undefined;
  readonly action: CompiledAction | undefined;
  readonly withPrototype: ContextId | undefined;
}

export type CompiledPattern = IncludePattern | MatchPattern;

export interface PopAction {
  readonly kind: "pop";
  readonly count: number;
}

export interface PushAction {
  readonly kind: "push";
  readonly targets: readonly ContextId[];
  readonly pop: number;
}

export interface SetAction {
  readonly kind: "set";
  readonly targets: readonly ContextId[];
  readonly pop: number;
}

export interface EmbedAction {
  readonly kind: "embed";
  readonly target: ContextId;
  readonly embedScope: readonly ScopeId[];
  readonly escape: RegexId;
  readonly escapeCaptures: readonly CompiledCapture[] | undefined;
  readonly pop: number;
}

export interface BranchAction {
  readonly kind: "branch";
  readonly branchPoint: string;
  readonly alternatives: readonly ContextId[];
  readonly pop: number;
}

export interface FailAction {
  readonly kind: "fail";
  readonly branchPoint: string;
}

export type CompiledAction =
  | PopAction
  | PushAction
  | SetAction
  | EmbedAction
  | BranchAction
  | FailAction;

export interface EmulatedRegexOptions {
  readonly hiddenCaptures?: number[];
  readonly lazyCompile?: boolean;
  readonly strategy?: string | null;
  readonly transfers?: [number, number[]][];
}

export interface CompiledRegex {
  readonly kind: "native" | "emulated";
  readonly source: string;
  readonly flags: string;
  readonly options: EmulatedRegexOptions | undefined;
  readonly anchoredAtLineStart: boolean;
}

export interface PushScopeEvent {
  readonly offset: number;
  readonly op: "push";
  readonly scopes: readonly ScopeId[];
}

export interface PopScopeEvent {
  readonly offset: number;
  readonly op: "pop";
  readonly count: number;
}

export interface ClearScopeEvent {
  readonly offset: number;
  readonly op: "clear";
  readonly count: number | "all";
}

export interface RestoreScopeEvent {
  readonly offset: number;
  readonly op: "restore";
}

// Scope boundary events emitted by the runtime state machine for a single line.
export type ScopeEvent =
  | PushScopeEvent
  | PopScopeEvent
  | ClearScopeEvent
  | RestoreScopeEvent;
