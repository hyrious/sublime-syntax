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
