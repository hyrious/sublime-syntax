import { toRegExpDetails } from "oniguruma-to-es";
import type { CompiledRegex, RegexId } from "../ir.ts";

export interface RegexTranspileOptions {
  readonly target?: "ES2025" | "ES2024" | "ES2018";
  readonly accuracy?: "default" | "strict";
}

// Checks whether a compiled JS regex pattern can only ever match at index 0 of a single line.
function isAnchoredAtLineStart(source: string): boolean {
  if (source.length == 0 || source.charCodeAt(0) != 94 /* '^' */) {
    return false;
  }
  let depth = 0;
  let inClass = false;
  for (let i = 1; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    if (ch == 92 /* '\\' */) {
      i++;
      continue;
    }
    if (inClass) {
      if (ch == 93 /* ']' */) inClass = false;
      continue;
    }
    if (ch == 91 /* '[' */) {
      inClass = true;
    } else if (ch == 40 /* '(' */) {
      depth++;
    } else if (ch == 41 /* ')' */) {
      if (depth > 0) depth--;
    } else if (ch == 124 /* '|' */ && depth == 0) {
      return false;
    }
  }
  return true;
}

// Rewrites cross-pattern backreferences (e.g. `\1`, `\3` referencing captures from a parent
// `push`/`set`/`embed` match) into ASCII placeholders that `oniguruma-to-es` preserves verbatim.
function rewriteExternalBackrefs(pattern: string, forceExternal = false): string {
  if (!pattern.includes("\\")) return pattern;

  let out = "";
  let groupCount = 0;
  let classDepth = 0;
  let classJustOpened = false;
  // Track free-spacing mode `(?x)` via a stack of group-scoped flags.
  const xModeStack: boolean[] = [false];
  let i = 0;
  const len = pattern.length;

  while (i < len) {
    const ch = pattern.charCodeAt(i);
    const inXMode = xModeStack[xModeStack.length - 1];

    if (ch == 92 /* '\\' */) {
      if (i + 1 >= len) {
        out += "\\";
        break;
      }
      const next = pattern.charCodeAt(i + 1);
      if (classDepth == 0 && next >= 49 /* '1' */ && next <= 57 /* '9' */) {
        const refNum = next - 48;
        if (forceExternal || refNum > groupCount) {
          // Wrap in a non-capturing group only when immediately followed by a quantifier.
          const after = i + 2 < len ? pattern.charCodeAt(i + 2) : 0;
          const needsGroup =
            after == 42 /* '*' */ ||
            after == 43 /* '+' */ ||
            after == 63 /* '?' */ ||
            after == 123 /* '{' */;
          const placeholder = `__SUBLIME_BR_${refNum}__`;
          out += needsGroup ? `(?:${placeholder})` : placeholder;
          i += 2;
          continue;
        }
      }
      out += pattern.slice(i, i + 2);
      i += 2;
      classJustOpened = false;
      continue;
    }

    if (classDepth > 0) {
      if (ch == 91 /* '[' */ && i + 1 < len && pattern.charCodeAt(i + 1) == 58 /* ':' */) {
        const close = pattern.indexOf(":]", i + 2);
        if (close != -1) {
          out += pattern.slice(i, close + 2);
          i = close + 2;
          classJustOpened = false;
          continue;
        }
      }
      if (ch == 91 /* '[' */) {
        classDepth++;
        classJustOpened = true;
        out += "[";
        i++;
        continue;
      }
      if (ch == 93 /* ']' */ && !classJustOpened) {
        classDepth--;
        out += "]";
        i++;
        continue;
      }
      if (ch == 94 /* '^' */ && classJustOpened) {
        out += "^";
        i++;
        continue;
      }
      classJustOpened = false;
      out += pattern[i];
      i++;
      continue;
    }

    if (inXMode && ch == 35 /* '#' */) {
      const nl = pattern.indexOf("\n", i);
      const end = nl == -1 ? len : nl + 1;
      out += pattern.slice(i, end);
      i = end;
      continue;
    }

    if (ch == 91 /* '[' */) {
      classDepth = 1;
      classJustOpened = true;
      out += "[";
      i++;
      continue;
    }

    if (ch == 40 /* '(' */) {
      if (i + 1 < len && pattern.charCodeAt(i + 1) == 63 /* '?' */) {
        const c2 = i + 2 < len ? pattern.charCodeAt(i + 2) : 0;
        if (c2 == 35 /* '#' */) {
          // Inline comment (?#...)
          let j = i + 3;
          while (j < len) {
            if (pattern.charCodeAt(j) == 92 /* '\\' */) {
              j += 2;
              continue;
            }
            if (pattern.charCodeAt(j) == 41 /* ')' */) {
              j++;
              break;
            }
            j++;
          }
          out += pattern.slice(i, j);
          i = j;
          continue;
        }
        // Check inline mode modifiers: (?x), (?-x), (?i-x:...)
        const modMatch = /^\(\?([imsx]*)(?:-([imsx]*))?([:)])/.exec(pattern.slice(i));
        if (modMatch != null) {
          let nextX = inXMode;
          if (modMatch[1].includes("x")) nextX = true;
          if (modMatch[2]?.includes("x")) nextX = false;
          if (modMatch[3] == ")") {
            // Standalone modifier (?x) updates current scope
            xModeStack[xModeStack.length - 1] = nextX;
            out += modMatch[0];
            i += modMatch[0].length;
            continue;
          }
          // Scoped modifier (?x:...) pushes a group frame
          xModeStack.push(nextX);
          out += modMatch[0];
          i += modMatch[0].length;
          continue;
        }
        if (c2 == 60 /* '<' */) {
          const c3 = i + 3 < len ? pattern.charCodeAt(i + 3) : 0;
          if (c3 != 61 /* '=' */ && c3 != 33 /* '!' */) {
            groupCount++;
          }
        } else if (c2 == 39 /* "'" */) {
          groupCount++;
        }
        xModeStack.push(inXMode);
      } else {
        groupCount++;
        xModeStack.push(inXMode);
      }
      out += "(";
      i++;
      continue;
    }

    if (ch == 41 /* ')' */ && xModeStack.length > 1) {
      xModeStack.pop();
    }

    out += pattern[i];
    i++;
  }

  return out;
}

export class RegexPool {
  readonly regexes: CompiledRegex[] = [];
  private readonly intern = new Map<string, RegexId>();
  private readonly target: "ES2025" | "ES2024" | "ES2018";
  private readonly accuracy: "default" | "strict";

  constructor(options: RegexTranspileOptions = {}) {
    this.target = options.target ?? "ES2024";
    this.accuracy = options.accuracy ?? "default";
  }

  compile(
    onigPattern: string,
    diagnosticContext: string,
    forceExternalBackrefs = false,
  ): RegexId {
    const cacheKey = forceExternalBackrefs ? `E\0${onigPattern}` : onigPattern;
    const existing = this.intern.get(cacheKey);
    if (existing != null) {
      return existing;
    }

    try {
      const prepared = rewriteExternalBackrefs(onigPattern, forceExternalBackrefs);
      const details = toRegExpDetails(prepared, {
        target: this.target,
        accuracy: this.accuracy,
        global: true,
        hasIndices: true,
        // Keep Unicode boundaries for identifiers, use native boundaries for keyword lists.
        rules: { asciiWordBoundaries: !/\\[wpP]|\[:(?:alpha|alnum|upper|lower|word):/.test(prepared) },
      });

      const compiled: CompiledRegex = {
        kind: details.options != null ? "emulated" : "native",
        // Approximate Oniguruma's expanded word class with one Unicode property.
        source: details.pattern.replaceAll(String.raw`[\p{L}\p{M}\p{N}\p{Pc}]`, String.raw`\p{ID_Continue}`),
        // Group zero already has an offset and length. Keep indices for possible captures.
        flags: /\((?!\?(?:[:=!]|<[=!]))/.test(details.pattern)
          ? details.flags : details.flags.replace("d", ""),
        options: details.options,
        anchoredAtLineStart: isAnchoredAtLineStart(details.pattern),
      };

      const id = this.regexes.length;
      this.regexes.push(compiled);
      this.intern.set(cacheKey, id);
      return id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to transpile Oniguruma regex in ${diagnosticContext}:\n  pattern: ${JSON.stringify(onigPattern)}\n  reason: ${msg}`,
      );
    }
  }
}
