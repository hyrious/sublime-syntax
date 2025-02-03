import { EmulatedRegExp } from "oniguruma-to-es";
import type { CompiledRegex, RegexId } from "../ir.ts";

export interface RegexMatch {
  readonly start: number;
  readonly end: number;
  readonly indices: readonly ([number, number] | undefined)[];
}

export class RegexRunner {
  private readonly regexes: RegExp[];
  private readonly anchored: Uint8Array;
  // Per-line match cache using generation counters to avoid per-line allocations.
  private lineGen = 0;
  private readonly cacheGen: Int32Array;
  private readonly cacheStart: Int32Array;
  private readonly cacheMatch: (RegexMatch | null)[];

  constructor(compiled: readonly CompiledRegex[]) {
    const n = compiled.length;
    this.regexes = [];
    this.anchored = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = compiled[i];
      this.regexes.push(
        r.kind == "emulated"
          ? new EmulatedRegExp(r.source, r.flags, r.options)
          : new RegExp(r.source, r.flags),
      );
      if (r.anchoredAtLineStart) {
        this.anchored[i] = 1;
      }
    }
    this.cacheGen = new Int32Array(n);
    this.cacheStart = new Int32Array(n);
    this.cacheMatch = [];
    for (let i = 0; i < n; i++) {
      this.cacheMatch.push(null);
    }
  }

  beginLine(): void {
    this.lineGen++;
    if (this.lineGen >= 0x7fffffff) {
      this.cacheGen.fill(0);
      this.lineGen = 1;
    }
  }

  // Search for the earliest match of `regexId` in `target` at or after `cursor`.
  search(
    regexId: RegexId,
    target: string,
    cursor: number,
    isFullLine: boolean,
  ): RegexMatch | null {
    if (cursor > 0 && this.anchored[regexId] == 1) {
      return null;
    }

    if (isFullLine && this.cacheGen[regexId] == this.lineGen) {
      const cached = this.cacheMatch[regexId];
      if (cached == null) {
        return null;
      }
      if (this.cacheStart[regexId] >= cursor) {
        return cached;
      }
    }

    const re = this.regexes[regexId];
    re.lastIndex = cursor;
    const execResult = re.exec(target) as
      | (RegExpExecArray & { indices?: ([number, number] | undefined)[] })
      | null;

    let match: RegexMatch | null = null;
    if (execResult != null) {
      const start = execResult.index;
      const end = start + execResult[0].length;
      const indices = execResult.indices ?? [[start, end]];
      match = { start, end, indices };
    }

    if (isFullLine) {
      this.cacheGen[regexId] = this.lineGen;
      this.cacheStart[regexId] = match != null ? match.start : -1;
      this.cacheMatch[regexId] = match;
    }

    return match;
  }
}
