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

export class RegexPool {
  readonly regexes: CompiledRegex[] = [];
  private readonly intern = new Map<string, RegexId>();
  private readonly target: "ES2025" | "ES2024" | "ES2018";
  private readonly accuracy: "default" | "strict";

  constructor(options: RegexTranspileOptions = {}) {
    this.target = options.target ?? "ES2024";
    this.accuracy = options.accuracy ?? "default";
  }

  compile(onigPattern: string, diagnosticContext: string): RegexId {
    const existing = this.intern.get(onigPattern);
    if (existing != null) {
      return existing;
    }

    try {
      const details = toRegExpDetails(onigPattern, {
        target: this.target,
        accuracy: this.accuracy,
        global: true,
        hasIndices: true,
      });

      const compiled: CompiledRegex = {
        kind: details.options != null ? "emulated" : "native",
        source: details.pattern,
        flags: details.flags,
        options: details.options,
        anchoredAtLineStart: isAnchoredAtLineStart(details.pattern),
      };

      const id = this.regexes.length;
      this.regexes.push(compiled);
      this.intern.set(onigPattern, id);
      return id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to transpile Oniguruma regex in ${diagnosticContext}:\n  pattern: ${JSON.stringify(onigPattern)}\n  reason: ${msg}`,
      );
    }
  }
}
