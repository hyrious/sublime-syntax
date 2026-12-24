import type { CompiledEngine, CompiledRegex } from "../ir.ts";
import { createEngine, type PackedEngineData } from "../runtime/bundle.ts";
import { isSelectorCandidate } from "../selector/eval.ts";
import { optimizeEngine } from "./optimize.ts";

// Reuse the optimizer's reachability walk to keep embedded languages without
// exposing them as additional entry points.
export function selectLanguages(data: PackedEngineData, queries: readonly string[]): CompiledEngine {
  if (!queries.length) throw new Error("Select at least one language");
  const engine = createEngine(data);
  const selected = new Set(queries.map((query) => {
    const lang = engine.resolveLanguage(query);
    if (!lang) throw new Error(`Unknown language "${query}"`);
    return lang.id;
  }));
  const languages = engine.languages.filter((lang) => selected.has(lang.id));
  const { contexts } = engine.getHighlighter(languages[0].id)!.ir;
  const optional = data.optional;
  function enabled(target: number): boolean {
    const language = optional?.[target];
    return language == null || selected.has(language);
  }
  const subset = optimizeEngine({
    formatVersion: 2,
    syntaxVersion: 2,
    languages,
    contexts: optional ? contexts.map((ctx) => ({
      ...ctx,
      patterns: ctx.patterns.filter((pattern) => {
        if (pattern.kind != "match") return true;
        const action = pattern.action;
        if (action?.kind != "push" && action?.kind != "set") return true;
        return action.targets.every(enabled);
      }),
    })) : contexts,
    scopes: data.s,
    regexes: data.r.map(([source, flags, options, anchored]): CompiledRegex => ({
      source,
      flags,
      kind: options ? "emulated" : "native",
      options: options ?? undefined,
      anchoredAtLineStart: anchored == 1,
    })),
    prototypes: data.p,
    syntaxRootScopes: data.sr,
    syntaxVersions: data.sv,
  }, { flattenIncludes: "none" });

  const symbolRules = engine.symbolRules.map(({ selector, kind, transformations }) => ({
    selectorRaw: selector.raw,
    selectorAst: selector.ast!,
    kind,
    transformations: transformations?.map(({ pattern, replacement }) => ({
      source: pattern.source,
      flags: pattern.flags,
      replacement,
    })),
  })).filter((rule) => subset.scopes.some((scope) => isSelectorCandidate(rule.selectorAst, scope)));
  return { ...subset, symbolRules };
}
