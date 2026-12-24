import { parseSelector, type ScopeSelector } from "../selector/index.ts";

export interface ThemeStyle {
  readonly color?: string;
  readonly background?: string;
  readonly fontStyle?: string;
  readonly className?: string;
}

export interface ThemeRule extends ThemeStyle {
  readonly selector: string;
}

export interface ColorScheme {
  readonly name?: string;
  readonly background?: string;
  readonly foreground?: string;
  readonly rules: readonly ThemeRule[];
}

// Shorthand mapping: `selector -> css class` (or `selector -> #color` / `rgb(...)` / `hsl(...)` / `ThemeStyle`).
export type ThemeMap = Readonly<Record<string, string | ThemeStyle>>;

export type ThemeInput = ColorScheme | ThemeMap | CompiledTheme;

export interface ThemeMatch {
  // Most specific contributing selector. Indices cover all contributing rules.
  readonly selector: string;
  readonly style: ThemeStyle;
  readonly matchedIndices: readonly number[];
}

export interface CompiledTheme {
  readonly name?: string;
  readonly background?: string;
  readonly foreground?: string;
  readonly isCompiledTheme: true;
  resolve(scopeStack: readonly string[]): ThemeStyle | null;
  inspect(scopeStack: readonly string[]): ThemeMatch | null;
}

interface InternalRule {
  readonly selector: ScopeSelector;
  readonly text: string;
  readonly style: ThemeStyle;
}

function isColorValue(value: string): boolean {
  const v = value.trim();
  return (
    v.startsWith("#") ||
    v.startsWith("rgb(") ||
    v.startsWith("rgba(") ||
    v.startsWith("hsl(") ||
    v.startsWith("hsla(") ||
    v.startsWith("oklch(") ||
    v.startsWith("var(")
  );
}

function normalizeMapToRules(map: ThemeMap): ThemeRule[] {
  const rules: ThemeRule[] = [];
  for (const [selector, val] of Object.entries(map)) {
    if (typeof val === "string") {
      rules.push(
        isColorValue(val)
          ? { selector, color: val.trim() }
          : { selector, className: val.trim() },
      );
    } else {
      rules.push({ selector, ...val });
    }
  }
  return rules;
}

export function isCompiledTheme(input: ThemeInput): input is CompiledTheme {
  return "isCompiledTheme" in input && input.isCompiledTheme === true;
}

export function compileTheme(input: ThemeInput): CompiledTheme {
  if (isCompiledTheme(input)) return input;

  const isScheme = "rules" in input && Array.isArray(input.rules);
  const rawRules: readonly ThemeRule[] = isScheme
    ? (input as ColorScheme).rules
    : normalizeMapToRules(input as ThemeMap);

  const compiledRules: InternalRule[] = rawRules.map((r) => ({
    selector: parseSelector(r.selector),
    text: r.selector,
    style: {
      color: r.color,
      background: r.background,
      fontStyle: r.fontStyle,
      className: r.className,
    },
  }));

  const properties = ["color", "background", "fontStyle", "className"] as const;
  interface Resolved {
    primary: InternalRule;
    winners: InternalRule[];
    style: ThemeStyle;
  }
  const ruleCache = new Map<string, Resolved | null>();

  function resolveRules(scopeStack: readonly string[]): Resolved | null {
    if (!scopeStack.length) return null;
    const cacheKey = scopeStack.join(" ");
    const cached = ruleCache.get(cacheKey);
    if (cached !== undefined) return cached;

    // Score once per selector. Later declarations win ties independently per property.
    const scores = [0, 0, 0, 0];
    const winners: InternalRule[] = [];
    let bestScore = 0;
    let primary: InternalRule | undefined;
    for (const rule of compiledRules) {
      const score = rule.selector.score(scopeStack);
      if (!score) continue;
      for (let i = 0; i < properties.length; i++) {
        if (rule.style[properties[i]] == null || score < scores[i]) continue;
        scores[i] = score;
        winners[i] = rule;
        if (score >= bestScore) {
          bestScore = score;
          primary = rule;
        }
      }
    }
    const result = primary ? {
      primary,
      winners,
      style: {
        color: winners[0]?.style.color,
        background: winners[1]?.style.background,
        fontStyle: winners[2]?.style.fontStyle,
        className: winners[3]?.style.className,
      },
    } : null;
    if (ruleCache.size < 4096) ruleCache.set(cacheKey, result);
    return result;
  }

  function inspect(scopeStack: readonly string[]): ThemeMatch | null {
    const result = resolveRules(scopeStack);
    if (!result) return null;
    const indices = new Set<number>();
    for (const rule of new Set(result.winners)) {
      if (!rule) continue;
      for (const index of rule.selector.matchedIndices(scopeStack)) indices.add(index);
    }
    return {
      selector: result.primary.text,
      style: result.style,
      matchedIndices: [...indices].sort((a, b) => a - b),
    };
  }

  return {
    name: isScheme ? (input as ColorScheme).name : undefined,
    background: isScheme ? (input as ColorScheme).background : undefined,
    foreground: isScheme ? (input as ColorScheme).foreground : undefined,
    isCompiledTheme: true,
    resolve(scopeStack: readonly string[]): ThemeStyle | null {
      return resolveRules(scopeStack)?.style ?? null;
    },
    inspect,
  };
}

// Create a new ColorScheme by extending a base scheme with extra/override rules or a shorthand map.
export function extendTheme(
  base: ColorScheme,
  overrides: readonly ThemeRule[] | ThemeMap,
  meta?: { name?: string; background?: string; foreground?: string },
): ColorScheme {
  const extraRules = Array.isArray(overrides)
    ? overrides
    : normalizeMapToRules(overrides as ThemeMap);
  return {
    name: meta?.name ?? base.name,
    background: meta?.background ?? base.background,
    foreground: meta?.foreground ?? base.foreground,
    rules: [...base.rules, ...extraRules],
  };
}
