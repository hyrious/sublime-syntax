import type {
  CompiledAction,
  CompiledContext,
  CompiledCapture,
  CompiledEngine,
  CompiledLanguage,
  CompiledPattern,
  CompiledRegex,
  ContextId,
  MatchPattern,
  RegexId,
} from "../ir.ts";

export interface OptimizeEngineOptions {
  // Include flattening strategy:
  // - "smart" (default): inline small or single-use include targets to avoid code-size blowup.
  // - "all": flatten every include completely (`engine.flattened = true`).
  // - "none": skip include flattening (still performs dead context & regex elimination).
  readonly flattenIncludes?: "smart" | "all" | "none";
  // Max pattern count for inlining multi-use include targets in "smart" mode (default: 8).
  readonly inlineThreshold?: number;
  // Strip `context.name` debug strings to reduce output size (default: false).
  readonly stripNames?: boolean;
}

function flattenAllPatterns(
  contexts: readonly CompiledContext[],
  prototypes: readonly number[],
  contextId: ContextId,
  includeOwnPrototype: boolean,
  visiting = new Set<ContextId>(),
): MatchPattern[] {
  if (visiting.has(contextId)) return [];
  visiting.add(contextId);

  const ctx = contexts[contextId];
  const result: MatchPattern[] = [];

  if (includeOwnPrototype && ctx.metaIncludePrototype) {
    const protoId = prototypes[ctx.syntaxId];
    if (protoId != null && protoId != -1 && protoId != contextId) {
      result.push(...flattenAllPatterns(contexts, prototypes, protoId, false, visiting));
    }
  }

  for (let i = 0; i < ctx.patterns.length; i++) {
    const pat = ctx.patterns[i];
    if (pat.kind == "match") {
      result.push(pat);
    } else {
      const targetCtx = contexts[pat.target];
      const applyProto = pat.applyPrototype && targetCtx.metaIncludePrototype;
      result.push(...flattenAllPatterns(contexts, prototypes, pat.target, applyProto, visiting));
    }
  }

  visiting.delete(contextId);
  return result;
}

function countIncludeRefs(contexts: readonly CompiledContext[]): Int32Array {
  const counts = new Int32Array(contexts.length);
  for (let i = 0; i < contexts.length; i++) {
    const pats = contexts[i].patterns;
    for (let j = 0; j < pats.length; j++) {
      const p = pats[j];
      if (p.kind == "include") {
        counts[p.target]++;
      }
    }
  }
  return counts;
}

function flattenSmartPatterns(
  contexts: readonly CompiledContext[],
  prototypes: readonly number[],
  includeRefCounts: Int32Array,
  inlineThreshold: number,
  contextId: ContextId,
  visiting = new Set<ContextId>(),
): CompiledPattern[] {
  if (visiting.has(contextId)) return [];
  visiting.add(contextId);

  const ctx = contexts[contextId];
  const result: CompiledPattern[] = [];

  for (let i = 0; i < ctx.patterns.length; i++) {
    const pat = ctx.patterns[i];
    if (pat.kind == "match") {
      result.push(pat);
      continue;
    }

    const targetCtx = contexts[pat.target];
    const applyProto = pat.applyPrototype && targetCtx.metaIncludePrototype;
    const isSmall = targetCtx.patterns.length <= inlineThreshold;
    const isSingleUse = includeRefCounts[pat.target] <= 1;

    // Inline when target is small or single-use (and not recursively visiting itself).
    if (!visiting.has(pat.target) && (isSmall || isSingleUse)) {
      if (applyProto) {
        const protoId = prototypes[targetCtx.syntaxId];
        if (protoId != null && protoId != -1 && protoId != pat.target) {
          result.push({
            kind: "include",
            target: protoId,
            applyPrototype: false,
          });
        }
      }
      const inlined = flattenSmartPatterns(
        contexts,
        prototypes,
        includeRefCounts,
        inlineThreshold,
        pat.target,
        visiting,
      );
      result.push(...inlined);
    } else {
      result.push(pat);
    }
  }

  visiting.delete(contextId);
  return result;
}

function remapCaptures(
  captures: readonly CompiledCapture[] | undefined,
  scopeId: (id: number) => number,
): CompiledCapture[] | undefined {
  return captures?.map((c) => ({ group: c.group, scopes: c.scopes.map(scopeId) }));
}

function remapAction(
  action: CompiledAction | undefined,
  ctxMap: Int32Array,
  regexMap: Int32Array,
  scopeId: (id: number) => number,
): CompiledAction | undefined {
  if (action == null) return undefined;
  switch (action.kind) {
    case "pop":
    case "fail":
      return action;
    case "push":
      return {
        kind: "push",
        targets: action.targets.map((id) => ctxMap[id]),
        pop: action.pop,
      };
    case "set":
      return {
        kind: "set",
        targets: action.targets.map((id) => ctxMap[id]),
        pop: action.pop,
      };
    case "embed":
      return {
        kind: "embed",
        target: ctxMap[action.target],
        embedScope: action.embedScope.map(scopeId),
        escape: regexMap[action.escape],
        escapeCaptures: remapCaptures(action.escapeCaptures, scopeId),
        pop: action.pop,
      };
    case "branch":
      return {
        kind: "branch",
        branchPoint: action.branchPoint,
        alternatives: action.alternatives.map((id) => ctxMap[id]),
        pop: action.pop,
      };
  }
}

export function optimizeEngine(
  engine: CompiledEngine,
  options: OptimizeEngineOptions = {},
): CompiledEngine {
  const mode = options.flattenIncludes ?? "smart";
  const inlineThreshold = options.inlineThreshold ?? 8;
  const stripNames = options.stripNames ?? false;

  // Step 1: Include flattening (before DCE so include-only contexts become unreachable).
  let workingContexts: CompiledContext[];
  if (mode == "all") {
    workingContexts = engine.contexts.map((ctx) => ({
      ...ctx,
      patterns: flattenAllPatterns(engine.contexts, engine.prototypes, ctx.id, false),
    }));
  } else if (mode == "smart") {
    const refCounts = countIncludeRefs(engine.contexts);
    workingContexts = engine.contexts.map((ctx) => ({
      ...ctx,
      patterns: flattenSmartPatterns(
        engine.contexts,
        engine.prototypes,
        refCounts,
        inlineThreshold,
        ctx.id,
      ),
    }));
  } else {
    workingContexts = engine.contexts.slice();
  }

  // Step 2: Reachability trace for dead context elimination.
  const reachableCtx = new Uint8Array(workingContexts.length);
  const queue: ContextId[] = [];

  const markCtx = (id: ContextId) => {
    if (id >= 0 && id < workingContexts.length && reachableCtx[id] == 0) {
      reachableCtx[id] = 1;
      queue.push(id);
    }
  };

  for (let i = 0; i < engine.languages.length; i++) {
    markCtx(engine.languages[i].rootContext);
  }
  const activeSyntax = new Set<number>();
  for (let head = 0; head < queue.length; head++) {
    const ctx = workingContexts[queue[head]];
    if (!activeSyntax.has(ctx.syntaxId)) {
      activeSyntax.add(ctx.syntaxId);
      markCtx(engine.prototypes[ctx.syntaxId]);
    }
    const pats = ctx.patterns;
    for (let i = 0; i < pats.length; i++) {
      const p = pats[i];
      if (p.kind == "include") {
        markCtx(p.target);
      } else {
        if (p.withPrototype != null) {
          markCtx(p.withPrototype);
        }
        const act = p.action;
        if (act != null) {
          switch (act.kind) {
            case "push":
            case "set":
              for (let j = 0; j < act.targets.length; j++) markCtx(act.targets[j]);
              break;
            case "embed":
              markCtx(act.target);
              break;
            case "branch":
              for (let j = 0; j < act.alternatives.length; j++) markCtx(act.alternatives[j]);
              break;
          }
        }
      }
    }
  }

  // Build dense ContextId remap table.
  const ctxMap = new Int32Array(workingContexts.length).fill(-1);
  let nextCtxId = 0;
  for (let i = 0; i < workingContexts.length; i++) {
    if (reachableCtx[i] == 1) {
      ctxMap[i] = nextCtxId++;
    }
  }

  // Step 3: Reachability trace for dead regex elimination.
  const reachableRegex = new Uint8Array(engine.regexes.length);
  for (let i = 0; i < engine.languages.length; i++) {
    const flm = engine.languages[i].firstLineMatch;
    if (flm >= 0 && flm < engine.regexes.length) {
      reachableRegex[flm] = 1;
    }
  }
  for (let i = 0; i < workingContexts.length; i++) {
    if (reachableCtx[i] == 0) continue;
    const pats = workingContexts[i].patterns;
    for (let j = 0; j < pats.length; j++) {
      const p = pats[j];
      if (p.kind == "match") {
        reachableRegex[p.regex] = 1;
        if (p.action?.kind == "embed") {
          reachableRegex[p.action.escape] = 1;
        }
      }
    }
  }

  const regexMap = new Int32Array(engine.regexes.length).fill(-1);
  const newRegexes: CompiledRegex[] = [];
  for (let i = 0; i < engine.regexes.length; i++) {
    if (reachableRegex[i] == 1) {
      regexMap[i] = newRegexes.length;
      newRegexes.push(engine.regexes[i]);
    }
  }

  // Step 4: Rebuild contexts, prototypes, and languages with dense remapped IDs.
  const scopes: string[] = [];
  const scopeMap = new Int32Array(engine.scopes.length).fill(-1);
  function scopeId(id: number): number {
    if (scopeMap[id] == -1) {
      scopeMap[id] = scopes.length;
      scopes.push(engine.scopes[id]);
    }
    return scopeMap[id];
  }

  let hasAnyInclude = false;
  const newContexts: CompiledContext[] = new Array(nextCtxId);
  for (let i = 0; i < workingContexts.length; i++) {
    const newId = ctxMap[i];
    if (newId == -1) continue;
    const old = workingContexts[i];
    const newPatterns: CompiledPattern[] = old.patterns.map((p) => {
      if (p.kind == "include") {
        hasAnyInclude = true;
        return {
          kind: "include",
          target: ctxMap[p.target],
          applyPrototype: p.applyPrototype,
        };
      }
      return {
        kind: "match",
        regex: regexMap[p.regex],
        scope: p.scope.map(scopeId),
        captures: remapCaptures(p.captures, scopeId),
        action: remapAction(p.action, ctxMap, regexMap, scopeId),
        withPrototype: p.withPrototype != null ? ctxMap[p.withPrototype] : undefined,
      };
    });

    newContexts[newId] = {
      id: newId,
      syntaxId: old.syntaxId,
      name: stripNames ? undefined : old.name,
      metaScope: old.metaScope.map(scopeId),
      metaContentScope: old.metaContentScope.map(scopeId),
      metaIncludePrototype: old.metaIncludePrototype,
      clearScopes: old.clearScopes,
      patterns: newPatterns,
    };
  }

  const newPrototypes = engine.prototypes.map((id) => (id >= 0 ? ctxMap[id] : -1));
  const newLanguages: CompiledLanguage[] = engine.languages.map((lang) => ({
    ...lang,
    rootContext: ctxMap[lang.rootContext],
    rootScopes: lang.rootScopes.map(scopeId),
    firstLineMatch: lang.firstLineMatch >= 0 ? regexMap[lang.firstLineMatch] : -1,
  }));

  return {
    formatVersion: 2,
    syntaxVersion: 2,
    scopes,
    contexts: newContexts,
    regexes: newRegexes,
    prototypes: newPrototypes,
    syntaxRootScopes: engine.syntaxRootScopes.map((ids, i) => activeSyntax.has(i) ? ids.map(scopeId) : []),
    syntaxVersions: engine.syntaxVersions,
    languages: newLanguages,
    symbolRules: engine.symbolRules,
    flattened: !hasAnyInclude,
  };
}
