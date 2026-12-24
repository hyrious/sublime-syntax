import { parseSelector } from "../selector/index.ts";
import type { ColorScheme } from "../theme/index.ts";

interface Scheme {
  name: string;
  variables?: Record<string, string>;
  globals: { foreground?: string; background?: string };
  rules: {
    scope: string;
    foreground?: string;
    background?: string;
    font_style?: string;
  }[];
}

// Like VS Code's jsonc.ts, skip quoted strings when stripping comments.
// Handle trailing commas after comments have been removed.
function parseScheme(source: string): Scheme {
  const json = source
    .replace(/"(?:[^"\\]|\\.)*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (s) => s.startsWith('"') ? s : " ")
    .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (s) => s == "," ? "" : s);
  return JSON.parse(json);
}

function hex(value: number): string {
  return Math.round(255 * Math.max(0, Math.min(1, value))).toString(16).padStart(2, "0");
}

function hsl(hue: number, saturation: number, lightness: number): string {
  const l = lightness / 100;
  const a = saturation / 100 * Math.min(l, 1 - l);
  function channel(offset: number) {
    const k = (offset + hue / 30) % 12;
    return hex(l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  }
  return "#" + channel(0) + channel(8) + channel(4);
}

// Compile the token styling subset used by Mariana.
export function compileColorScheme(source: string): ColorScheme {
  const scheme = parseScheme(source);
  function color(value?: string, seen = new Set<string>()): string | undefined {
    if (value == null) return;
    const ref = /^var\(([^)]+)\)$/.exec(value);
    if (ref) {
      const variable = scheme.variables?.[ref[1]];
      if (!variable || seen.has(value)) throw new Error(`Invalid color reference: ${value}`);
      return color(variable, seen.add(value));
    }
    const alpha = /^color\((.+)\s+alpha\(([\d.]+)\)\)$/.exec(value);
    if (alpha) return color(alpha[1], seen)!.slice(0, 7) + hex(Number(alpha[2]));
    if (/^#[\da-f]{6}([\da-f]{2})?$/i.test(value)) return value;
    const match = /^hsla?\(([\d.]+),\s*([\d.]+)%,\s*([\d.]+)%(?:,\s*([\d.]+))?\)$/.exec(value);
    if (!match) throw new Error(`Unsupported color: ${value}`);
    const rgb = hsl(Number(match[1]), Number(match[2]), Number(match[3]));
    return match[4] == null ? rgb : rgb + hex(Number(match[4]));
  }

  return {
    name: scheme.name,
    background: color(scheme.globals.background),
    foreground: color(scheme.globals.foreground),
    rules: scheme.rules.map((rule) => {
      parseSelector(rule.scope);
      return {
        selector: rule.scope,
        color: color(rule.foreground),
        background: color(rule.background),
        fontStyle: rule.font_style,
      };
    }),
  };
}
