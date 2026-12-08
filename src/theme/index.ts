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

  const ruleCache = new Map<string, InternalRule | null>();

  function findBestRule(scopeStack: readonly string[]): InternalRule | null {
    if (scopeStack.length == 0) return null;
    const cacheKey = scopeStack.join(" ");
    const cached = ruleCache.get(cacheKey);
    if (cached !== undefined) return cached;

    let bestScore = 0;
    let bestRule: InternalRule | null = null;
    for (let i = 0; i < compiledRules.length; i++) {
      const rule = compiledRules[i];
      const score = rule.selector.score(scopeStack);
      // Ties are broken in favor of later rules so overrides naturally win.
      if (score > 0 && score >= bestScore) {
        bestScore = score;
        bestRule = rule;
      }
    }
    if (ruleCache.size < 4096) ruleCache.set(cacheKey, bestRule);
    return bestRule;
  }

  function inspect(scopeStack: readonly string[]): ThemeMatch | null {
    const rule = findBestRule(scopeStack);
    if (!rule) return null;
    return {
      selector: rule.text,
      style: rule.style,
      matchedIndices: rule.selector.matchedIndices(scopeStack),
    };
  }

  return {
    name: isScheme ? (input as ColorScheme).name : undefined,
    background: isScheme ? (input as ColorScheme).background : undefined,
    foreground: isScheme ? (input as ColorScheme).foreground : undefined,
    isCompiledTheme: true,
    resolve(scopeStack: readonly string[]): ThemeStyle | null {
      return findBestRule(scopeStack)?.style ?? null;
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
