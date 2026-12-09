import type {
  CompiledCapture,
  CompiledContext,
  CompiledHighlighter,
  ContextId,
  MatchPattern,
  RegexId,
  ScopeEvent,
  ScopeId,
} from "../ir.ts";
import { RegexRunner, type RegexMatch, type RuntimeRegexEntry } from "./regex.ts";
import { advanceCodePoint } from "./string.ts";

export interface EmbedEscape {
  readonly escapeRegex: RegexId;
  readonly escapeCaptures: readonly CompiledCapture[] | undefined;
  // Stack depth to pop back to when this escape triggers.
  readonly popToDepth: number;
  readonly embedScopeCount: number;
  readonly backrefs: readonly (string | undefined)[] | undefined;
}

export interface ContextFrame {
  readonly syntaxId: number;
  readonly contextId: ContextId;
  readonly dynamicPrototypes: ContextId[];
  readonly suppressOwnPrototype: boolean;
  readonly metaScopeCount: number;
  readonly metaContentScopeCount: number;
  readonly hasClearScopes: boolean;
  readonly embedScopeCount: number;
  readonly backrefs: readonly (string | undefined)[] | undefined;
}

export interface BranchPoint {
  readonly name: string;
  readonly alternatives: readonly ContextId[];
  readonly nextAlternative: number;
  readonly line: number;
  readonly cursor: number;
  readonly stateSnapshot: ParserState;
  // Decisions already rejected at match.start before this branch was entered.
  readonly skippedPatterns: readonly MatchPattern[];
  readonly prefixEvents: ScopeEvent[];
  readonly withPrototype: ContextId | undefined;
  readonly inheritedDynamicProtos: ContextId[];
  readonly pattern: MatchPattern;
  readonly match: RegexMatch;
  readonly stackDepth: number;
  readonly backrefs: readonly (string | undefined)[] | undefined;
}

export interface RewindRequest {
  readonly toLine: number;
  readonly cursor: number;
  readonly state: ParserState;
  readonly prefixEvents: ScopeEvent[];
  readonly skippedPatterns: readonly MatchPattern[];
}

export interface ParserState {
  contextStack: ContextFrame[];
  scopeStack: ScopeId[];
  clearStack: ScopeId[][];
  embedEscapes: EmbedEscape[];
  branchPoints: BranchPoint[];
  // Rewinds already spent per branch anchor line. Deliberately outside the branch snapshot: a rewind
  // restores contexts and events but must not give the anchor line a fresh budget. Pruned with the
  // branch points it belongs to.
  branchRewinds: Map<number, number>;
  line: number;
}

export interface ResumeContext {
  readonly cursor: number;
  readonly prefixEvents: ScopeEvent[];
  readonly skippedPatterns: readonly MatchPattern[];
}

export interface HighlightLineResult {
  readonly events: ScopeEvent[];
  readonly endState: ParserState;
  readonly rewind: RewindRequest | undefined;
}

export interface LineHighlightEntry {
  readonly startScopes: ScopeId[];
  readonly startClearStack: ScopeId[][];
  readonly events: ScopeEvent[];
  readonly endState: ParserState;
}

export interface DocumentHighlightResult {
  readonly lineResults: LineHighlightEntry[];
}

export interface Token {
  readonly start: number;
  readonly end: number;
  readonly scopes: ScopeId[];
}

export interface TokenizeLineResult {
  readonly tokens: Token[];
  readonly endState: ParserState;
}

export interface PositionInspection {
  readonly scopes: ScopeId[];
  readonly contexts: ContextId[];
}

export interface Highlighter {
  readonly ir: CompiledHighlighter;
  createState(): ParserState;
  highlightLine(
    line: string,
    state: ParserState,
    resume?: ResumeContext,
  ): HighlightLineResult;
  tokenizeLine(line: string, state: ParserState): TokenizeLineResult;
  // Highlight a multi-line document with cross-line branch/fail backtracking up to 128 lines.
  highlightDocument(lines: readonly string[]): DocumentHighlightResult;
  tokenizeDocument(lines: readonly string[]): Token[][];
  // On-demand single-line inspection (Sublime-style): re-runs one line from its start state
  // to return the exact scope stack and context stack at `column` with zero hot-path overhead.
  inspectPosition(line: string, column: number, state: ParserState): PositionInspection;
}

interface InternalContextEvent {
  readonly offset: number;
  readonly contexts: ContextId[];
}

interface CapSpan {
  readonly start: number;
  readonly end: number;
  readonly group: number;
  readonly scopes: readonly ScopeId[];
}

interface ActiveCapture {
  readonly end: number;
  readonly count: number;
}

const MAX_STACK_DEPTH = 128;
const MAX_ZERO_WIDTH_STEPS = 64;
const MAX_BRANCH_REWIND_LINES = 128;
// Per anchor line, counted across replays so re-entering the same line cannot reset it. Exceeding it
// drops the branch point instead of spinning on a fail loop.
const MAX_BRANCH_REWINDS_PER_LINE = 256;

// Drop live branch points anchored at the current (line, cursor) when escaping a zero-width
// cycle via a forced character advance, so a subsequent `fail` cannot rewind back into the stuck cycle.
function pruneSameCursorBranchPoints(state: ParserState, cursor: number): void {
  const bps = state.branchPoints;
  for (let i = bps.length - 1; i >= 0; i--) {
    const bp = bps[i];
    if (bp.line == state.line && (bp.cursor == cursor || bp.match.start == cursor)) {
      bps.splice(i, 1);
    }
  }
}

function cloneState(state: ParserState, branchRewinds = state.branchRewinds): ParserState {
  return {
    contextStack: state.contextStack.map((f) => ({
      syntaxId: f.syntaxId,
      contextId: f.contextId,
      dynamicPrototypes: f.dynamicPrototypes.slice(),
      suppressOwnPrototype: f.suppressOwnPrototype,
      metaScopeCount: f.metaScopeCount,
      metaContentScopeCount: f.metaContentScopeCount,
      hasClearScopes: f.hasClearScopes,
      embedScopeCount: f.embedScopeCount,
      backrefs: f.backrefs,
    })),
    scopeStack: state.scopeStack.slice(),
    clearStack: state.clearStack.map((s) => s.slice()),
    embedEscapes: state.embedEscapes.slice(),
    branchPoints: state.branchPoints.slice(),
    branchRewinds: new Map(branchRewinds),
    line: state.line,
  };
}

function flattenContextPatterns(
  ir: CompiledHighlighter,
  contextId: ContextId,
  includeOwnPrototype: boolean,
  visiting = new Set<ContextId>(),
): MatchPattern[] {
  if (visiting.has(contextId)) {
    return [];
  }
  visiting.add(contextId);

  const ctx = ir.contexts[contextId];
  const result: MatchPattern[] = [];

  if (includeOwnPrototype && ctx.metaIncludePrototype) {
    const protoId = ir.prototypes[ctx.syntaxId];
    if (protoId != null && protoId != -1 && protoId != contextId) {
      result.push(...flattenContextPatterns(ir, protoId, false, visiting));
    }
  }

  for (let i = 0; i < ctx.patterns.length; i++) {
    const pat = ctx.patterns[i];
    if (pat.kind == "match") {
      result.push(pat);
    } else {
      const targetCtx = ir.contexts[pat.target];
      const applyProto = pat.applyPrototype && targetCtx.metaIncludePrototype;
      result.push(...flattenContextPatterns(ir, pat.target, applyProto, visiting));
    }
  }

  visiting.delete(contextId);
  return result;
}

function emitCaptures(
  events: ScopeEvent[],
  captures: readonly CompiledCapture[],
  match: RegexMatch,
): void {
  // Fast path for the common single-capture case without sorting or array allocation.
  if (captures.length == 1) {
    const cap = captures[0];
    const region = match.indices[cap.group];
    if (region != null) {
      const start = region[0] < match.start ? match.start : region[0];
      const end = region[1] > match.end ? match.end : region[1];
      if (end > start) {
        events.push({ offset: start, op: "push", scopes: cap.scopes });
        events.push({ offset: end, op: "pop", count: cap.scopes.length });
      }
    }
    return;
  }

  const spans: CapSpan[] = [];
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const region = match.indices[cap.group];
    if (region == null) continue;
    const start = region[0] < match.start ? match.start : region[0];
    const end = region[1] > match.end ? match.end : region[1];
    if (end > start) {
      spans.push({ start, end, group: cap.group, scopes: cap.scopes });
    }
  }

  if (spans.length == 0) return;

  spans.sort((a, b) => a.start - b.start || b.end - a.end || a.group - b.group);

  const active: ActiveCapture[] = [];

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    while (active.length > 0 && active[active.length - 1].end <= span.start) {
      const top = active.pop()!;
      events.push({ offset: top.end, op: "pop", count: top.count });
    }
    const clampedEnd = active.length > 0 ? Math.min(span.end, active[active.length - 1].end) : span.end;
    if (clampedEnd > span.start) {
      events.push({ offset: span.start, op: "push", scopes: span.scopes });
      active.push({ end: clampedEnd, count: span.scopes.length });
    }
  }

  while (active.length > 0) {
    const top = active.pop()!;
    events.push({ offset: top.end, op: "pop", count: top.count });
  }
}

function applySingleScopeEvent(
  ev: ScopeEvent,
  scopeStack: ScopeId[],
  clearStack: ScopeId[][],
): void {
  switch (ev.op) {
    case "push":
      for (let j = 0; j < ev.scopes.length; j++) {
        scopeStack.push(ev.scopes[j]);
      }
      break;
    case "pop":
      if (ev.count > 0) {
        scopeStack.splice(Math.max(0, scopeStack.length - ev.count), ev.count);
      }
      break;
    case "clear":
      if (ev.count == "all") {
        clearStack.push(scopeStack.slice());
        scopeStack.length = 0;
      } else {
        const n = Math.min(ev.count, scopeStack.length);
        clearStack.push(scopeStack.splice(scopeStack.length - n, n));
      }
      break;
    case "restore": {
      const restored = clearStack.pop();
      if (restored != null) {
        for (let j = 0; j < restored.length; j++) {
          scopeStack.push(restored[j]);
        }
      }
      break;
    }
  }
}

export function applyScopeEvents(
  lineLength: number,
  initialScopes: readonly ScopeId[],
  initialClearStack: readonly (readonly ScopeId[])[],
  events: readonly ScopeEvent[],
): Token[] {
  const scopeStack = initialScopes.slice();
  const clearStack = initialClearStack.map((s) => s.slice());
  const tokens: Token[] = [];
  let pos = 0;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.offset > pos) {
      tokens.push({
        start: pos,
        end: ev.offset,
        scopes: scopeStack.slice(),
      });
      pos = ev.offset;
    }
    applySingleScopeEvent(ev, scopeStack, clearStack);
  }

  if (pos < lineLength) {
    tokens.push({
      start: pos,
      end: lineLength,
      scopes: scopeStack.slice(),
    });
  }

  return tokens;
}

function snapshotContexts(state: ParserState): ContextId[] {
  const stack = state.contextStack;
  const ids: ContextId[] = new Array(stack.length);
  for (let i = 0; i < stack.length; i++) {
    ids[i] = stack[i].contextId;
  }
  return ids;
}

function recordContexts(
  contextEvents: InternalContextEvent[] | undefined,
  offset: number,
  state: ParserState,
): void {
  if (contextEvents == null) return;
  contextEvents.push({ offset, contexts: snapshotContexts(state) });
}

function extractCaptureStrings(
  line: string,
  match: RegexMatch,
): readonly (string | undefined)[] | undefined {
  if (match.indices.length <= 1) return undefined;
  const caps: (string | undefined)[] = new Array(match.indices.length);
  for (let i = 0; i < match.indices.length; i++) {
    const pair = match.indices[i];
    caps[i] = pair != null ? line.slice(pair[0], pair[1]) : undefined;
  }
  return caps;
}

function createFrame(
  ctx: CompiledContext,
  dynamicPrototypes: ContextId[],
  suppressOwnPrototype: boolean,
  embedScopeCount: number,
  backrefs: readonly (string | undefined)[] | undefined,
): ContextFrame {
  return {
    syntaxId: ctx.syntaxId,
    contextId: ctx.id,
    dynamicPrototypes,
    suppressOwnPrototype,
    metaScopeCount: ctx.metaScope.length,
    metaContentScopeCount: ctx.metaContentScope.length,
    hasClearScopes: ctx.clearScopes != null,
    embedScopeCount,
    backrefs,
  };
}

function pushScopes(
  state: ParserState,
  events: ScopeEvent[],
  offset: number,
  scopes: readonly ScopeId[],
): void {
  if (scopes.length == 0) return;
  events.push({ offset, op: "push", scopes });
  for (let i = 0; i < scopes.length; i++) {
    state.scopeStack.push(scopes[i]);
  }
}

function popScopes(
  state: ParserState,
  events: ScopeEvent[],
  offset: number,
  count: number,
): void {
  if (count <= 0) return;
  events.push({ offset, op: "pop", count });
  state.scopeStack.splice(Math.max(0, state.scopeStack.length - count), count);
}

function clearScopes(
  state: ParserState,
  events: ScopeEvent[],
  offset: number,
  clear: number | "all",
): void {
  events.push({ offset, op: "clear", count: clear });
  if (clear == "all") {
    state.clearStack.push(state.scopeStack.slice());
    state.scopeStack.length = 0;
  } else {
    const n = Math.min(clear, state.scopeStack.length);
    state.clearStack.push(state.scopeStack.splice(state.scopeStack.length - n, n));
  }
}

function restoreScopes(state: ParserState, events: ScopeEvent[], offset: number): void {
  events.push({ offset, op: "restore" });
  const restored = state.clearStack.pop();
  if (restored != null) {
    for (let i = 0; i < restored.length; i++) {
      state.scopeStack.push(restored[i]);
    }
  }
}

function popFrameCompletely(state: ParserState, events: ScopeEvent[], offset: number): void {
  if (state.contextStack.length <= 1) return;
  const frame = state.contextStack.pop()!;
  if (frame.metaContentScopeCount > 0) {
    popScopes(state, events, offset, frame.metaContentScopeCount);
  }
  if (frame.metaScopeCount > 0) {
    popScopes(state, events, offset, frame.metaScopeCount);
  }
  if (frame.hasClearScopes) {
    restoreScopes(state, events, offset);
  }
  if (frame.embedScopeCount > 0) {
    popScopes(state, events, offset, frame.embedScopeCount);
  }
  while (state.embedEscapes.length > 0 && state.embedEscapes[state.embedEscapes.length - 1].popToDepth >= state.contextStack.length) {
    state.embedEscapes.pop();
  }
}

function emitMatchScopes(
  events: ScopeEvent[],
  pattern: MatchPattern,
  match: RegexMatch,
): void {
  if (match.end <= match.start) return;
  if (pattern.scope.length > 0) {
    events.push({ offset: match.start, op: "push", scopes: pattern.scope });
  }
  if (pattern.captures != null) {
    emitCaptures(events, pattern.captures, match);
  }
  if (pattern.scope.length > 0) {
    events.push({ offset: match.end, op: "pop", count: pattern.scope.length });
  }
}

export interface SharedRuntimeResources {
  readonly runner: RegexRunner;
  readonly flatOwnPatterns: readonly (readonly MatchPattern[])[];
  readonly flatSyntaxPrototypes: readonly (readonly MatchPattern[] | null)[];
  readonly contextNeedsBackrefs: Uint8Array;
}

function computeContextBackrefMask(
  flatOwnPatterns: readonly (readonly MatchPattern[])[],
  runner: RegexRunner,
): Uint8Array {
  const mask = new Uint8Array(flatOwnPatterns.length);
  for (let c = 0; c < flatOwnPatterns.length; c++) {
    const pats = flatOwnPatterns[c];
    for (let i = 0; i < pats.length; i++) {
      if (runner.isBackrefRegex(pats[i].regex)) {
        mask[c] = 1;
        break;
      }
    }
  }
  return mask;
}

export function buildSharedRuntimeResources(
  contexts: readonly CompiledContext[],
  prototypes: readonly number[],
  regexes: readonly RuntimeRegexEntry[],
  flattened?: boolean,
): SharedRuntimeResources {
  const runner = new RegexRunner(regexes);
  if (flattened) {
    const flatOwnPatterns = contexts.map((ctx) => ctx.patterns as MatchPattern[]);
    const flatSyntaxPrototypes = prototypes.map((protoId) => (protoId != -1 ? (contexts[protoId].patterns as MatchPattern[]) : null));
    const contextNeedsBackrefs = computeContextBackrefMask(flatOwnPatterns, runner);
    return { runner, flatOwnPatterns, flatSyntaxPrototypes, contextNeedsBackrefs };
  }

  const irLike = { contexts, prototypes } as CompiledHighlighter;
  const flatOwnPatterns = contexts.map((ctx) => flattenContextPatterns(irLike, ctx.id, false));
  const flatSyntaxPrototypes = prototypes.map((protoId) => (protoId != -1 ? flattenContextPatterns(irLike, protoId, false) : null));
  const contextNeedsBackrefs = computeContextBackrefMask(flatOwnPatterns, runner);
  return { runner, flatOwnPatterns, flatSyntaxPrototypes, contextNeedsBackrefs };
}

export class RuntimeHighlighter implements Highlighter {
  readonly ir: CompiledHighlighter;
  private readonly runner: RegexRunner;
  private readonly flatOwnPatterns: readonly (readonly MatchPattern[])[];
  private readonly flatSyntaxPrototypes: readonly (readonly MatchPattern[] | null)[];
  private readonly contextNeedsBackrefs: Uint8Array;

  constructor(ir: CompiledHighlighter, shared?: SharedRuntimeResources) {
    this.ir = ir;
    const res = shared ?? buildSharedRuntimeResources(ir.contexts, ir.prototypes, ir.regexes, ir.flattened);
    this.runner = res.runner;
    this.flatOwnPatterns = res.flatOwnPatterns;
    this.flatSyntaxPrototypes = res.flatSyntaxPrototypes;
    this.contextNeedsBackrefs = res.contextNeedsBackrefs;
  }

  private anyContextNeedsBackrefs(
    targets: readonly ContextId[],
    withPrototype: ContextId | undefined,
  ): boolean {
    const mask = this.contextNeedsBackrefs;
    if (withPrototype != null && mask[withPrototype] == 1) return true;
    for (let i = 0; i < targets.length; i++) {
      if (mask[targets[i]] == 1) return true;
    }
    return false;
  }

  createState(): ParserState {
    const rootCtx = this.ir.contexts[this.ir.rootContext];
    const scopeStack: ScopeId[] = [...this.ir.rootScopes];
    const clearStack: ScopeId[][] = [];

    if (rootCtx.clearScopes != null) {
      if (rootCtx.clearScopes == "all") {
        clearStack.push(scopeStack.slice());
        scopeStack.length = 0;
      } else {
        const n = Math.min(rootCtx.clearScopes, scopeStack.length);
        clearStack.push(scopeStack.splice(scopeStack.length - n, n));
      }
    }
    for (let i = 0; i < rootCtx.metaScope.length; i++) {
      scopeStack.push(rootCtx.metaScope[i]);
    }
    for (let i = 0; i < rootCtx.metaContentScope.length; i++) {
      scopeStack.push(rootCtx.metaContentScope[i]);
    }

    return {
      contextStack: [createFrame(rootCtx, [], false, 0, undefined)],
      scopeStack,
      clearStack,
      embedEscapes: [],
      branchPoints: [],
      branchRewinds: new Map(),
      line: 0,
    };
  }

  highlightLine(
    line: string,
    inputState: ParserState,
    resume?: ResumeContext,
  ): HighlightLineResult {
    return this.runLineInPlace(line, cloneState(inputState), resume);
  }

  tokenizeLine(line: string, inputState: ParserState): TokenizeLineResult {
    const { events, endState } = this.highlightLine(line, inputState);
    const tokens = applyScopeEvents(line.length, inputState.scopeStack, inputState.clearStack, events);
    return { tokens, endState };
  }

  highlightDocument(lines: readonly string[]): DocumentHighlightResult {
    const lineResults: LineHighlightEntry[] = [];
    let state = this.createState();
    let i = 0;
    let pendingResume: ResumeContext | undefined = undefined;

    while (i < lines.length) {
      const startScopes = pendingResume != null ? lineResults[i].startScopes : state.scopeStack.slice();
      const startClearStack = pendingResume != null ? lineResults[i].startClearStack : state.clearStack.map((s) => s.slice());

      // Mutate `state` in place during the line, then store an independent snapshot on the entry
      // so incremental re-highlighting and on-demand inspection can safely reuse any line's endState.
      const res = this.runLineInPlace(lines[i], state, pendingResume);
      pendingResume = undefined;

      if (res.rewind != null) {
        i = res.rewind.toLine;
        lineResults.length = i + 1;
        state = res.rewind.state;
        pendingResume = {
          cursor: res.rewind.cursor,
          prefixEvents: res.rewind.prefixEvents,
          skippedPatterns: res.rewind.skippedPatterns,
        };
        continue;
      }

      const entry: LineHighlightEntry = {
        startScopes,
        startClearStack,
        events: res.events,
        endState: cloneState(res.endState),
      };
      if (i < lineResults.length) {
        lineResults[i] = entry;
      } else {
        lineResults.push(entry);
      }
      state = res.endState;
      i++;
    }

    return { lineResults };
  }

  tokenizeDocument(lines: readonly string[]): Token[][] {
    const { lineResults } = this.highlightDocument(lines);
    const result: Token[][] = [];
    for (let i = 0; i < lineResults.length; i++) {
      const lr = lineResults[i];
      result.push(applyScopeEvents(lines[i].length, lr.startScopes, lr.startClearStack, lr.events));
    }
    return result;
  }

  inspectPosition(line: string, column: number, inputState: ParserState): PositionInspection {
    const col = Math.max(0, Math.min(column, line.length));
    const contextEvents: InternalContextEvent[] = [];
    const { events } = this.runLineInPlace(line, cloneState(inputState), undefined, contextEvents);

    const scopeStack = inputState.scopeStack.slice();
    const clearStack = inputState.clearStack.map((s) => s.slice());
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.offset > col) break;
      applySingleScopeEvent(ev, scopeStack, clearStack);
    }

    let contexts = snapshotContexts(inputState);
    for (let i = 0; i < contextEvents.length; i++) {
      const cev = contextEvents[i];
      if (cev.offset > col) break;
      contexts = cev.contexts;
    }

    return { scopes: scopeStack, contexts: contexts.slice() };
  }

  private runLineInPlace(
    line: string,
    state: ParserState,
    resume?: ResumeContext,
    contextEvents?: InternalContextEvent[],
  ): HighlightLineResult {
    const events: ScopeEvent[] = resume != null ? resume.prefixEvents.slice() : [];
    const branchContextPrefixes = contextEvents != null ? new Map<BranchPoint, InternalContextEvent[]>() : undefined;
    const runner = this.runner;
    const contexts = this.ir.contexts;
    runner.beginLine();

    let cursor = resume != null ? resume.cursor : 0;
    let zeroWidthSteps = 0;
    let nonConsumingPushCursor = -1;
    let nonConsumingPushPre = -1;
    let nonConsumingPushPost = -1;
    let skippedAtCursor = -1;
    let skippedPatterns: MatchPattern[] | null = null;
    if (resume != null && resume.skippedPatterns.length > 0) {
      skippedAtCursor = cursor;
      skippedPatterns = resume.skippedPatterns.slice();
    }

    while (cursor <= line.length) {
      if (skippedPatterns != null && cursor != skippedAtCursor) {
        skippedPatterns = null;
        skippedAtCursor = -1;
      }
      // 1. Check active embed escapes; earliest start wins.
      let earliestEscape: EmbedEscape | null = null;
      let earliestEscapeMatch: RegexMatch | null = null;
      const escapes = state.embedEscapes;
      for (let i = 0; i < escapes.length; i++) {
        const esc = escapes[i];
        const m = runner.search(esc.escapeRegex, line, cursor, true, esc.backrefs);
        if (m != null && (earliestEscapeMatch == null || m.start < earliestEscapeMatch.start)) {
          earliestEscape = esc;
          earliestEscapeMatch = m;
        }
      }

      const isFullLine = earliestEscapeMatch == null;
      const searchTarget = earliestEscapeMatch == null ? line : line.slice(0, earliestEscapeMatch.start);
      const topFrame = state.contextStack[state.contextStack.length - 1];
      const currentDepth = state.contextStack.length;
      const armedPre = cursor == nonConsumingPushCursor && currentDepth > nonConsumingPushPre && currentDepth <= nonConsumingPushPost ? nonConsumingPushPre : -1;

      // 2. Search effective patterns: dynamicPrototypes, own syntax prototype, own patterns.
      let winnerPattern: MatchPattern | null = null;
      let winnerMatch: RegexMatch | null = null;
      let winnerFromPrototype = false;
      let winnerDynProtoIdx = -1;
      let winnerWouldLoop = false;
      let hitCursor = false;

      const frameBackrefs = topFrame.backrefs;
      const dynProtos = topFrame.dynamicPrototypes;
      for (let d = 0; d < dynProtos.length && !hitCursor; d++) {
        const pats = this.flatOwnPatterns[dynProtos[d]];
        for (let i = 0; i < pats.length; i++) {
          const pat = pats[i];
          if (skippedPatterns != null && skippedPatterns.includes(pat)) continue;
          const m = runner.search(pat.regex, searchTarget, cursor, isFullLine, frameBackrefs, pat.action == null);
          if (m != null) {
            if (winnerMatch == null || m.start < winnerMatch.start || (m.start == winnerMatch.start && winnerWouldLoop)) {
              const wouldLoop = armedPre != -1 && m.end == cursor && pat.action?.kind == "pop" && Math.max(1, currentDepth - pat.action.count) == armedPre;
              winnerPattern = pat;
              winnerMatch = m;
              winnerFromPrototype = false;
              winnerDynProtoIdx = d;
              winnerWouldLoop = wouldLoop;
              if (m.start == cursor && !wouldLoop) {
                hitCursor = true;
                break;
              }
            }
          }
        }
      }

      if (!hitCursor && !topFrame.suppressOwnPrototype) {
        const topCtx = contexts[topFrame.contextId];
        if (topCtx.metaIncludePrototype) {
          const protoPats = this.flatSyntaxPrototypes[topFrame.syntaxId];
          if (protoPats != null) {
            for (let i = 0; i < protoPats.length; i++) {
              const pat = protoPats[i];
              if (skippedPatterns != null && skippedPatterns.includes(pat)) continue;
              const m = runner.search(pat.regex, searchTarget, cursor, isFullLine, frameBackrefs, pat.action == null);
              if (m != null) {
                if (winnerMatch == null || m.start < winnerMatch.start || (m.start == winnerMatch.start && winnerWouldLoop)) {
                  const wouldLoop = armedPre != -1 && m.end == cursor && pat.action?.kind == "pop" && Math.max(1, currentDepth - pat.action.count) == armedPre;
                  winnerPattern = pat;
                  winnerMatch = m;
                  winnerFromPrototype = true;
                  winnerDynProtoIdx = -1;
                  winnerWouldLoop = wouldLoop;
                  if (m.start == cursor && !wouldLoop) {
                    hitCursor = true;
                    break;
                  }
                }
              }
            }
          }
        }
      }

      if (!hitCursor) {
        const ownPats = this.flatOwnPatterns[topFrame.contextId];
        for (let i = 0; i < ownPats.length; i++) {
          const pat = ownPats[i];
          if (skippedPatterns != null && skippedPatterns.includes(pat)) continue;
          const m = runner.search(pat.regex, searchTarget, cursor, isFullLine, frameBackrefs, pat.action == null);
          if (m != null) {
            if (winnerMatch == null || m.start < winnerMatch.start || (m.start == winnerMatch.start && winnerWouldLoop)) {
              const wouldLoop = armedPre != -1 && m.end == cursor && pat.action?.kind == "pop" && Math.max(1, currentDepth - pat.action.count) == armedPre;
              winnerPattern = pat;
              winnerMatch = m;
              winnerFromPrototype = false;
              winnerDynProtoIdx = -1;
              winnerWouldLoop = wouldLoop;
              if (m.start == cursor && !wouldLoop) {
                break;
              }
            }
          }
        }
      }

      // 3. If an embed escape starts at or before the winner, execute the escape.
      if (earliestEscape != null && earliestEscapeMatch != null && (winnerMatch == null || earliestEscapeMatch.start <= winnerMatch.start)) {
        while (state.contextStack.length > earliestEscape.popToDepth) {
          popFrameCompletely(state, events, earliestEscapeMatch.start);
        }
        recordContexts(contextEvents, earliestEscapeMatch.start, state);
        if (earliestEscape.escapeCaptures != null && earliestEscapeMatch.end > earliestEscapeMatch.start) {
          emitCaptures(events, earliestEscape.escapeCaptures, earliestEscapeMatch);
        }
        if (earliestEscapeMatch.end == cursor) {
          zeroWidthSteps++;
          if (zeroWidthSteps > MAX_ZERO_WIDTH_STEPS) {
            pruneSameCursorBranchPoints(state, cursor);
            cursor = advanceCodePoint(line, cursor);
            zeroWidthSteps = 0;
          }
        } else {
          cursor = earliestEscapeMatch.end;
          zeroWidthSteps = 0;
        }
        continue;
      }

      if (winnerPattern == null || winnerMatch == null) {
        break;
      }

      const pattern = winnerPattern;
      const match = winnerMatch;
      const start = match.start;
      const end = match.end;
      const action = pattern.action;

      // Reject zero-width match with no action to guarantee termination.
      if (end == start && action == null) {
        cursor = advanceCodePoint(line, start);
        zeroWidthSteps = 0;
        continue;
      }

      // A non-consuming pop landing back on the pre-push depth at the same cursor would
      // loop indefinitely. Advance one character (Sublime Text / syntect semantics) so
      // inner contexts that already popped stay popped and the next token can match.
      if (winnerWouldLoop) {
        pruneSameCursorBranchPoints(state, cursor);
        cursor = advanceCodePoint(line, cursor);
        zeroWidthSteps = 0;
        nonConsumingPushCursor = -1;
        nonConsumingPushPre = -1;
        nonConsumingPushPost = -1;
        continue;
      }

      // 4. Execute action with v2 scope boundary semantics.
      if (action == null) {
        emitMatchScopes(events, pattern, match);
      } else if (action.kind == "pop") {
        const popCount = Math.min(action.count, Math.max(0, state.contextStack.length - 1));
        if (popCount > 0) {
          const top = state.contextStack[state.contextStack.length - 1];
          if (top.metaContentScopeCount > 0) {
            popScopes(state, events, start, top.metaContentScopeCount);
          }
          emitMatchScopes(events, pattern, match);
          state.contextStack.pop();
          if (top.metaScopeCount > 0) {
            popScopes(state, events, end, top.metaScopeCount);
          }
          if (top.hasClearScopes) {
            restoreScopes(state, events, end);
          }
          if (top.embedScopeCount > 0) {
            popScopes(state, events, end, top.embedScopeCount);
          }
          for (let p = 1; p < popCount; p++) {
            popFrameCompletely(state, events, end);
          }
          while (state.embedEscapes.length > 0 && state.embedEscapes[state.embedEscapes.length - 1].popToDepth >= state.contextStack.length) {
            state.embedEscapes.pop();
          }
          recordContexts(contextEvents, end, state);
        } else {
          emitMatchScopes(events, pattern, match);
        }
        if (state.contextStack.length <= nonConsumingPushPre) {
          nonConsumingPushCursor = -1;
          nonConsumingPushPre = -1;
          nonConsumingPushPost = -1;
        }
      } else if (action.kind == "push") {
        const prePushDepth = state.contextStack.length;
        if (action.pop > 0) {
          const popCount = Math.min(action.pop, Math.max(0, state.contextStack.length - 1));
          for (let p = 0; p < popCount; p++) {
            popFrameCompletely(state, events, start);
          }
        }

        const parentFrame = state.contextStack[state.contextStack.length - 1];
        const parentDynamicProtos = winnerDynProtoIdx != -1 ? parentFrame.dynamicPrototypes.slice(0, winnerDynProtoIdx) : parentFrame.dynamicPrototypes;
        const inheritSuppressProto = winnerFromPrototype || parentFrame.suppressOwnPrototype;
        const targets = action.targets;
        const enteredContexts: CompiledContext[] = [];
        const pushBackrefs = this.anyContextNeedsBackrefs(targets, pattern.withPrototype) ? extractCaptureStrings(line, match) : undefined;

        for (let i = 0; i < targets.length; i++) {
          if (state.contextStack.length >= MAX_STACK_DEPTH) break;
          const ctx = contexts[targets[i]];
          const isLast = i == targets.length - 1;
          const nextDynProtos = isLast && pattern.withPrototype != null ? [...parentDynamicProtos, pattern.withPrototype] : parentDynamicProtos.slice();
          const suppressProto = inheritSuppressProto && ctx.syntaxId == parentFrame.syntaxId;

          if (ctx.clearScopes != null) {
            clearScopes(state, events, start, ctx.clearScopes);
          }
          pushScopes(state, events, start, ctx.metaScope);
          if (start == end) {
            pushScopes(state, events, end, ctx.metaContentScope);
          }
          state.contextStack.push(createFrame(ctx, nextDynProtos, suppressProto, 0, pushBackrefs));
          enteredContexts.push(ctx);
        }
        recordContexts(contextEvents, start, state);

        emitMatchScopes(events, pattern, match);

        if (start != end) {
          for (let i = 0; i < enteredContexts.length; i++) {
            pushScopes(state, events, end, enteredContexts[i].metaContentScope);
          }
        }
        if (end == cursor && action.pop == 0 && enteredContexts.length > 0) {
          nonConsumingPushCursor = end;
          nonConsumingPushPre = prePushDepth;
          nonConsumingPushPost = Math.max(prePushDepth + 1, state.contextStack.length);
        }
      } else if (action.kind == "set") {
        const requestedPop = Math.max(1, action.pop);
        const popCount = Math.min(requestedPop, Math.max(0, state.contextStack.length - 1));
        const poppedFrames: ContextFrame[] = [];
        for (let p = 0; p < popCount; p++) {
          poppedFrames.push(state.contextStack.pop()!);
        }

        const topPopped = poppedFrames[0];
        const baseDynProtos = popCount == 1 && topPopped != null ? topPopped.dynamicPrototypes : state.contextStack[state.contextStack.length - 1].dynamicPrototypes;
        const inheritedDynamicProtos = winnerDynProtoIdx != -1 ? baseDynProtos.slice(0, winnerDynProtoIdx) : baseDynProtos;
        const inheritSuppressProto = winnerFromPrototype || (topPopped?.suppressOwnPrototype ?? false);
        const transferredEmbedScopeCount = popCount == 1 && topPopped != null && action.targets.length > 0 ? topPopped.embedScopeCount : 0;
        const syntaxVersions = this.ir.syntaxVersions;
        const setBackrefs = this.anyContextNeedsBackrefs(action.targets, pattern.withPrototype) ? (extractCaptureStrings(line, match) ?? topPopped?.backrefs) : undefined;

        // Pop meta_content_scope of v2 popped frames at `start` (does not cover triggering match).
        // In v1 syntaxes, `meta_content_scope` covers the match that triggers `set` (pops at `end`).
        for (let p = 0; p < poppedFrames.length; p++) {
          const f = poppedFrames[p];
          const isV1 = syntaxVersions != null && syntaxVersions[f.syntaxId] == 1;
          if (f.metaContentScopeCount > 0 && !isV1) {
            popScopes(state, events, start, f.metaContentScopeCount);
          }
        }

        let poppedHasClosingScopes = false;
        for (let p = 0; p < poppedFrames.length; p++) {
          const f = poppedFrames[p];
          const isV1 = syntaxVersions != null && syntaxVersions[f.syntaxId] == 1;
          const closingEmbed = p == 0 && transferredEmbedScopeCount > 0 ? 0 : f.embedScopeCount;
          if (f.metaScopeCount > 0 || (isV1 && f.metaContentScopeCount > 0) || f.hasClearScopes || closingEmbed > 0) {
            poppedHasClosingScopes = true;
            break;
          }
        }

        if (!poppedHasClosingScopes) {
          // Popped frame(s) have no meta_scope/clear_scopes to keep until `end`, so new
          // targets' `clear_scopes` and `meta_scope` take effect immediately at `start`.
          const entered: CompiledContext[] = [];
          for (let i = 0; i < action.targets.length; i++) {
            if (state.contextStack.length >= MAX_STACK_DEPTH) break;
            const ctx = contexts[action.targets[i]];
            const isLast = i == action.targets.length - 1;
            const nextDynProtos = isLast && pattern.withPrototype != null ? [...inheritedDynamicProtos, pattern.withPrototype] : inheritedDynamicProtos.slice();
            const suppressProto = inheritSuppressProto && (topPopped == null || ctx.syntaxId == topPopped.syntaxId);
            if (ctx.clearScopes != null) {
              clearScopes(state, events, start, ctx.clearScopes);
            }
            pushScopes(state, events, start, ctx.metaScope);
            if (start == end) {
              pushScopes(state, events, end, ctx.metaContentScope);
            }
            state.contextStack.push(createFrame(ctx, nextDynProtos, suppressProto, i == 0 ? transferredEmbedScopeCount : 0, setBackrefs));
            entered.push(ctx);
          }
          recordContexts(contextEvents, start, state);
          emitMatchScopes(events, pattern, match);
          if (start != end) {
            for (let i = 0; i < entered.length; i++) {
              pushScopes(state, events, end, entered[i].metaContentScope);
            }
          }
        } else {
          // Popped frame(s) carry meta_scope/clear_scopes that cover the triggering match
          // until `end`; apply new targets' frames after closing popped scopes at `end`.
          const combinedNewMetaScopes: ScopeId[] = [];
          for (let i = 0; i < action.targets.length; i++) {
            const ms = contexts[action.targets[i]].metaScope;
            for (let j = 0; j < ms.length; j++) {
              combinedNewMetaScopes.push(ms[j]);
            }
          }

          if (end > start && combinedNewMetaScopes.length > 0) {
            events.push({ offset: start, op: "push", scopes: combinedNewMetaScopes });
          }
          emitMatchScopes(events, pattern, match);
          if (end > start && combinedNewMetaScopes.length > 0) {
            events.push({ offset: end, op: "pop", count: combinedNewMetaScopes.length });
          }

          for (let p = 0; p < poppedFrames.length; p++) {
            const f = poppedFrames[p];
            const isV1 = syntaxVersions != null && syntaxVersions[f.syntaxId] == 1;
            if (isV1 && f.metaContentScopeCount > 0) {
              popScopes(state, events, end, f.metaContentScopeCount);
            }
            if (f.metaScopeCount > 0) {
              popScopes(state, events, end, f.metaScopeCount);
            }
            if (f.hasClearScopes) {
              restoreScopes(state, events, end);
            }
            const closingEmbed = p == 0 && transferredEmbedScopeCount > 0 ? 0 : f.embedScopeCount;
            if (closingEmbed > 0) {
              popScopes(state, events, end, closingEmbed);
            }
          }

          for (let i = 0; i < action.targets.length; i++) {
            if (state.contextStack.length >= MAX_STACK_DEPTH) break;
            const ctx = contexts[action.targets[i]];
            const isLast = i == action.targets.length - 1;
            const nextDynProtos = isLast && pattern.withPrototype != null ? [...inheritedDynamicProtos, pattern.withPrototype] : inheritedDynamicProtos.slice();
            const suppressProto = inheritSuppressProto && (topPopped == null || ctx.syntaxId == topPopped.syntaxId);
            if (ctx.clearScopes != null) {
              clearScopes(state, events, end, ctx.clearScopes);
            }
            pushScopes(state, events, end, ctx.metaScope);
            pushScopes(state, events, end, ctx.metaContentScope);
            state.contextStack.push(createFrame(ctx, nextDynProtos, suppressProto, i == 0 ? transferredEmbedScopeCount : 0, setBackrefs));
          }
          recordContexts(contextEvents, end, state);
        }

        while (state.embedEscapes.length > 0 && state.embedEscapes[state.embedEscapes.length - 1].popToDepth >= state.contextStack.length) {
          state.embedEscapes.pop();
        }
        if (end == cursor && nonConsumingPushCursor == end && state.contextStack.length > nonConsumingPushPost) {
          nonConsumingPushPost = state.contextStack.length;
        }
      } else if (action.kind == "embed") {
        if (action.pop > 0) {
          const popCount = Math.min(action.pop, Math.max(0, state.contextStack.length - 1));
          for (let p = 0; p < popCount; p++) {
            popFrameCompletely(state, events, start);
          }
          if (popCount > 0) {
            recordContexts(contextEvents, start, state);
          }
        }

        const popToDepth = state.contextStack.length;
        const targetCtx = contexts[action.target];
        const parentEmbedFrame = state.contextStack[state.contextStack.length - 1];
        const rawParentDynProtos = parentEmbedFrame.dynamicPrototypes;
        const parentDynamicProtos = winnerDynProtoIdx != -1 ? rawParentDynProtos.slice(0, winnerDynProtoIdx) : rawParentDynProtos;
        const nextDynProtos = pattern.withPrototype != null ? [...parentDynamicProtos, pattern.withPrototype] : parentDynamicProtos.slice();

        const isV1Embedder = this.ir.syntaxVersions != null && this.ir.syntaxVersions[parentEmbedFrame.syntaxId] == 1;
        const targetRootScopes = targetCtx.syntaxId != parentEmbedFrame.syntaxId ? (this.ir.syntaxRootScopes[targetCtx.syntaxId] ?? []) : [];
        const effectiveEmbedScopes = action.embedScope.length > 0 ? (isV1Embedder && targetRootScopes.length > 0 ? [...action.embedScope, ...targetRootScopes] : action.embedScope) : targetRootScopes;

        if (state.contextStack.length < MAX_STACK_DEPTH) {
          const needsEmbedBackrefs = runner.isBackrefRegex(action.escape) || this.contextNeedsBackrefs[action.target] == 1 || (pattern.withPrototype != null && this.contextNeedsBackrefs[pattern.withPrototype] == 1);
          const embedBackrefs = needsEmbedBackrefs ? extractCaptureStrings(line, match) : undefined;
          pushScopes(state, events, start, targetCtx.metaScope);
          emitMatchScopes(events, pattern, match);
          pushScopes(state, events, end, effectiveEmbedScopes);
          if (targetCtx.clearScopes != null) {
            clearScopes(state, events, end, targetCtx.clearScopes);
          }
          pushScopes(state, events, end, targetCtx.metaContentScope);

          state.contextStack.push(createFrame(targetCtx, nextDynProtos, false, effectiveEmbedScopes.length, embedBackrefs));
          recordContexts(contextEvents, end, state);
          state.embedEscapes.push({
            escapeRegex: action.escape,
            escapeCaptures: action.escapeCaptures,
            popToDepth,
            embedScopeCount: effectiveEmbedScopes.length,
            backrefs: embedBackrefs,
          });
          if (end == cursor && action.pop == 0) {
            nonConsumingPushCursor = end;
            nonConsumingPushPre = popToDepth;
            nonConsumingPushPost = Math.max(popToDepth + 1, state.contextStack.length);
          }
        } else {
          emitMatchScopes(events, pattern, match);
        }
      } else if (action.kind == "branch") {
        if (action.pop > 0) {
          const popCount = Math.min(action.pop, Math.max(0, state.contextStack.length - 1));
          for (let p = 0; p < popCount; p++) {
            popFrameCompletely(state, events, start);
          }
          if (popCount > 0) {
            recordContexts(contextEvents, start, state);
          }
        }

        if (action.alternatives.length > 0 && state.contextStack.length < MAX_STACK_DEPTH) {
          const rawParentDynProtos = state.contextStack[state.contextStack.length - 1].dynamicPrototypes;
          const inheritedDynamicProtos = winnerDynProtoIdx != -1 ? rawParentDynProtos.slice(0, winnerDynProtoIdx) : rawParentDynProtos.slice();
          const snapshot = cloneState(state);
          const stackDepth = state.contextStack.length;
          const branchBackrefs = this.anyContextNeedsBackrefs(action.alternatives, pattern.withPrototype) ? extractCaptureStrings(line, match) : undefined;
          const bp: BranchPoint = {
            name: action.branchPoint,
            alternatives: action.alternatives,
            nextAlternative: 1,
            line: state.line,
            cursor: end,
            stateSnapshot: snapshot,
            // Only a match starting where those patterns were rejected inherits the skip set.
            skippedPatterns: skippedPatterns != null && start == cursor ? skippedPatterns.slice() : [],
            prefixEvents: events.slice(),
            withPrototype: pattern.withPrototype,
            inheritedDynamicProtos,
            pattern,
            match,
            stackDepth,
            backrefs: branchBackrefs,
          };
          state.branchPoints.push(bp);
          if (branchContextPrefixes != null && contextEvents != null) {
            branchContextPrefixes.set(bp, contextEvents.slice());
          }

          const firstCtx = contexts[action.alternatives[0]];
          const nextDynProtos = pattern.withPrototype != null ? [...inheritedDynamicProtos, pattern.withPrototype] : inheritedDynamicProtos.slice();

          if (firstCtx.clearScopes != null) {
            clearScopes(state, events, start, firstCtx.clearScopes);
          }
          pushScopes(state, events, start, firstCtx.metaScope);
          state.contextStack.push(createFrame(firstCtx, nextDynProtos, false, 0, branchBackrefs));
          recordContexts(contextEvents, start, state);
          emitMatchScopes(events, pattern, match);
          pushScopes(state, events, end, firstCtx.metaContentScope);
          if (end == cursor && action.pop == 0) {
            nonConsumingPushCursor = end;
            nonConsumingPushPre = stackDepth;
            nonConsumingPushPost = Math.max(stackDepth + 1, state.contextStack.length);
          }
        } else {
          emitMatchScopes(events, pattern, match);
        }
      } else if (action.kind == "fail") {
        let bpIdx = -1;
        for (let i = state.branchPoints.length - 1; i >= 0; i--) {
          if (state.branchPoints[i].name == action.branchPoint) {
            bpIdx = i;
            break;
          }
        }
        if (bpIdx != -1) {
          const bp = state.branchPoints[bpIdx];
          const lineDist = state.line - bp.line;
          const sameLine = bp.line == state.line;
          const rewinds = state.branchRewinds.get(bp.line) ?? 0;
          // Counted against the anchor line, and cross-line rewinds count too: each one replays every
          // line in between.
          const withinRewindBudget = lineDist <= MAX_BRANCH_REWIND_LINES && rewinds < MAX_BRANCH_REWINDS_PER_LINE;
          if (withinRewindBudget) {
            state.branchRewinds.set(bp.line, rewinds + 1);
          }
          if (bp.nextAlternative < bp.alternatives.length && withinRewindBudget) {
            const nextAltId = bp.alternatives[bp.nextAlternative];
            const updatedBp: BranchPoint = {
              name: bp.name,
              alternatives: bp.alternatives,
              nextAlternative: bp.nextAlternative + 1,
              line: bp.line,
              cursor: bp.cursor,
              stateSnapshot: bp.stateSnapshot,
              skippedPatterns: bp.skippedPatterns,
              prefixEvents: bp.prefixEvents,
              withPrototype: bp.withPrototype,
              inheritedDynamicProtos: bp.inheritedDynamicProtos,
              pattern: bp.pattern,
              match: bp.match,
              stackDepth: bp.stackDepth,
              backrefs: bp.backrefs,
            };

            const restoredState = cloneState(bp.stateSnapshot, state.branchRewinds);
            restoredState.branchPoints.push(updatedBp);

            const restoredEvents = bp.prefixEvents.slice();
            const savedCtxPrefix = branchContextPrefixes?.get(bp);
            if (branchContextPrefixes != null && savedCtxPrefix != null) {
              branchContextPrefixes.set(updatedBp, savedCtxPrefix);
            }
            const restoredContextEvents = contextEvents != null ? (savedCtxPrefix?.slice() ?? []) : undefined;
            const nextCtx = contexts[nextAltId];
            const nextDynProtos = bp.withPrototype != null ? [...bp.inheritedDynamicProtos, bp.withPrototype] : bp.inheritedDynamicProtos.slice();

            if (nextCtx.clearScopes != null) {
              clearScopes(restoredState, restoredEvents, bp.match.start, nextCtx.clearScopes);
            }
            pushScopes(restoredState, restoredEvents, bp.match.start, nextCtx.metaScope);
            restoredState.contextStack.push(createFrame(nextCtx, nextDynProtos, false, 0, bp.backrefs));
            recordContexts(restoredContextEvents, bp.match.start, restoredState);
            emitMatchScopes(restoredEvents, bp.pattern, bp.match);
            pushScopes(restoredState, restoredEvents, bp.cursor, nextCtx.metaContentScope);

            if (sameLine) {
              state = restoredState;
              events.length = 0;
              for (let j = 0; j < restoredEvents.length; j++) {
                events.push(restoredEvents[j]);
              }
              if (contextEvents != null && restoredContextEvents != null) {
                contextEvents.length = 0;
                for (let j = 0; j < restoredContextEvents.length; j++) {
                  contextEvents.push(restoredContextEvents[j]);
                }
              }
              cursor = bp.cursor;
              // A zero-width branch rewinds onto the position where those patterns were rejected, so
              // they stay skipped. A consuming branch lands past it and the set no longer applies.
              if (bp.cursor == bp.match.start) {
                skippedAtCursor = cursor;
                skippedPatterns = bp.skippedPatterns.slice();
              } else {
                skippedAtCursor = -1;
                skippedPatterns = null;
              }
              zeroWidthSteps = 0;
              nonConsumingPushCursor = -1;
              nonConsumingPushPre = -1;
              nonConsumingPushPost = -1;
              continue;
            } else {
              return {
                events,
                endState: state,
                rewind: {
                  toLine: bp.line,
                  cursor: bp.cursor,
                  state: restoredState,
                  prefixEvents: restoredEvents,
                  skippedPatterns: bp.cursor == bp.match.start ? bp.skippedPatterns : [],
                },
              };
            }
          } else if (withinRewindBudget) {
            // All branch alternatives exhausted: rewind to before the branch match and
            // skip the failed branch pattern at `bp.match.start` so subsequent rules can match.
            const restoredState = cloneState(bp.stateSnapshot, state.branchRewinds);
            const restoredEvents = bp.prefixEvents.slice();
            const savedCtxPrefix = branchContextPrefixes?.get(bp);
            const restoredContextEvents = contextEvents != null ? (savedCtxPrefix?.slice() ?? []) : undefined;

            if (sameLine) {
              state = restoredState;
              events.length = 0;
              for (let j = 0; j < restoredEvents.length; j++) {
                events.push(restoredEvents[j]);
              }
              if (contextEvents != null && restoredContextEvents != null) {
                contextEvents.length = 0;
                for (let j = 0; j < restoredContextEvents.length; j++) {
                  contextEvents.push(restoredContextEvents[j]);
                }
              }
              cursor = bp.match.start;
              skippedAtCursor = cursor;
              skippedPatterns = [...bp.skippedPatterns, bp.pattern];
              zeroWidthSteps = 0;
              nonConsumingPushCursor = -1;
              nonConsumingPushPre = -1;
              nonConsumingPushPost = -1;
              continue;
            } else {
              return {
                events,
                endState: state,
                rewind: {
                  toLine: bp.line,
                  cursor: bp.match.start,
                  state: restoredState,
                  prefixEvents: restoredEvents,
                  skippedPatterns: [...bp.skippedPatterns, bp.pattern],
                },
              };
            }
          } else {
            state.branchPoints.splice(bpIdx, 1);
          }
        }
        emitMatchScopes(events, pattern, match);
      }

      // Prune branch points whose owning stack frame was popped.
      while (state.branchPoints.length > 0 && state.contextStack.length <= state.branchPoints[state.branchPoints.length - 1].stackDepth) {
        state.branchPoints.pop();
      }

      if (end == cursor) {
        zeroWidthSteps++;
        if (zeroWidthSteps > MAX_ZERO_WIDTH_STEPS) {
          pruneSameCursorBranchPoints(state, cursor);
          cursor = advanceCodePoint(line, cursor);
          zeroWidthSteps = 0;
          nonConsumingPushCursor = -1;
          nonConsumingPushPre = -1;
          nonConsumingPushPost = -1;
        }
      } else {
        cursor = end;
        zeroWidthSteps = 0;
        nonConsumingPushCursor = -1;
        nonConsumingPushPre = -1;
        nonConsumingPushPost = -1;
      }
    }

    state.line++;
    const minLine = state.line - MAX_BRANCH_REWIND_LINES;
    if (state.branchRewinds.size > 0) {
      for (const anchorLine of state.branchRewinds.keys()) {
        if (anchorLine < minLine) state.branchRewinds.delete(anchorLine);
      }
    }
    if (state.branchPoints.length > 0) {
      let keepFrom = 0;
      while (keepFrom < state.branchPoints.length && state.branchPoints[keepFrom].line < minLine) {
        keepFrom++;
      }
      if (keepFrom > 0) {
        state.branchPoints.splice(0, keepFrom);
      }
    }

    return { events, endState: state, rewind: undefined };
  }
}

export function createHighlighter(ir: CompiledHighlighter): Highlighter {
  return new RuntimeHighlighter(ir);
}
