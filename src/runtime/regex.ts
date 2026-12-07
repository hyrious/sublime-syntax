import type { CompiledRegex, EmulatedRegexOptions, RegexId } from "../ir.ts";

export interface RegexMatch {
  readonly start: number;
  readonly end: number;
  readonly indices: readonly ([number, number] | undefined)[];
}

// Runtime regex entry: either an IR `CompiledRegex`, a pre-built native `RegExp` literal,
// or a tuple `[RegExp, EmulatedRegexOptions, anchoredAtLineStart?]` from AOT codegen.
export type RuntimeRegexEntry =
  | CompiledRegex
  | RegExp
  | readonly [RegExp, EmulatedRegexOptions | undefined, boolean?];

interface CaptureRule {
  hidden?: boolean;
  transferTo?: number;
}

interface EmulationState {
  readonly clipSearch: boolean;
  readonly captureMap: Map<number, CaptureRule> | null;
}

function buildEmulationState(options: EmulatedRegexOptions): EmulationState | null {
  const clipSearch = options.strategy === "clip_search";
  const hasHidden = options.hiddenCaptures != null && options.hiddenCaptures.length > 0;
  const hasTransfers = options.transfers != null && options.transfers.length > 0;
  if (!clipSearch && !hasHidden && !hasTransfers) {
    return null;
  }

  let captureMap: Map<number, CaptureRule> | null = null;
  if (hasHidden || hasTransfers) {
    captureMap = new Map<number, CaptureRule>();
    if (options.hiddenCaptures != null) {
      for (let i = 0; i < options.hiddenCaptures.length; i++) {
        captureMap.set(options.hiddenCaptures[i], { hidden: true });
      }
    }
    if (options.transfers != null) {
      for (let i = 0; i < options.transfers.length; i++) {
        const [to, fromList] = options.transfers[i];
        for (let j = 0; j < fromList.length; j++) {
          const from = fromList[j];
          const existing = captureMap.get(from);
          if (existing != null) {
            existing.transferTo = to;
          } else {
            captureMap.set(from, { transferTo: to });
          }
        }
      }
    }
  }

  return { clipSearch, captureMap };
}

function remapIndices(
  rawIndices: readonly ([number, number] | undefined)[],
  captureMap: Map<number, CaptureRule>,
): ([number, number] | undefined)[] {
  const out: ([number, number] | undefined)[] = [rawIndices[0]];
  const mappedNums: (number | null)[] = [0];

  for (let i = 1; i < rawIndices.length; i++) {
    const rule = captureMap.get(i);
    if (rule?.hidden) {
      mappedNums.push(null);
    } else {
      mappedNums.push(out.length);
      out.push(rawIndices[i]);
    }
    if (rule?.transferTo != null && rawIndices[i] != null) {
      const to = mappedNums[rule.transferTo];
      if (to != null && to > 0) {
        out[to] = rawIndices[i];
      }
    }
  }
  return out;
}

// Checks whether a regex source can only ever match at index 0 of a single line.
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

export class RegexRunner {
  private readonly regexes: RegExp[];
  private readonly emulations: (EmulationState | null)[];
  private readonly anchored: Uint8Array;
  // Per-line match cache using generation counters to avoid per-line allocations.
  private lineGen = 0;
  private readonly cacheGen: Int32Array;
  private readonly cacheStart: Int32Array;
  private readonly cacheMatch: (RegexMatch | null)[];

  constructor(compiled: readonly RuntimeRegexEntry[]) {
    const n = compiled.length;
    this.regexes = new Array(n);
    this.emulations = new Array(n);
    this.anchored = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const entry = compiled[i];
      if (entry instanceof RegExp) {
        this.regexes[i] = entry;
        this.emulations[i] = null;
        if (isAnchoredAtLineStart(entry.source)) {
          this.anchored[i] = 1;
        }
      } else if (Array.isArray(entry)) {
        const re = entry[0] as RegExp;
        const opts = entry[1] as EmulatedRegexOptions | undefined;
        const anch = entry[2] as boolean | undefined;
        this.regexes[i] = re;
        this.emulations[i] = opts != null ? buildEmulationState(opts) : null;
        if (anch ?? isAnchoredAtLineStart(re.source)) {
          this.anchored[i] = 1;
        }
      } else {
        const r = entry as CompiledRegex;
        this.regexes[i] = new RegExp(r.source, r.flags);
        this.emulations[i] =
          r.kind == "emulated" && r.options != null ? buildEmulationState(r.options) : null;
        if (r.anchoredAtLineStart) {
          this.anchored[i] = 1;
        }
      }
    }

    this.cacheGen = new Int32Array(n);
    this.cacheStart = new Int32Array(n);
    this.cacheMatch = new Array(n).fill(null);
  }

  beginLine(): void {
    this.lineGen++;
    if (this.lineGen >= 0x7fffffff) {
      this.cacheGen.fill(0);
      this.lineGen = 1;
    }
  }

  // Test whether `regexId` matches anywhere in `target` (used for `first_line_match`).
  test(regexId: RegexId, target: string): boolean {
    const re = this.regexes[regexId];
    re.lastIndex = 0;
    return re.exec(target) != null;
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
    const emu = this.emulations[regexId];

    let execResult: (RegExpExecArray & { indices?: ([number, number] | undefined)[] }) | null;
    let offset = 0;

    if (emu != null && emu.clipSearch && cursor > 0) {
      re.lastIndex = 0;
      offset = cursor;
      execResult = re.exec(target.slice(cursor)) as typeof execResult;
    } else {
      re.lastIndex = cursor;
      execResult = re.exec(target) as typeof execResult;
    }

    let match: RegexMatch | null = null;
    if (execResult != null) {
      const start = execResult.index + offset;
      const end = start + execResult[0].length;
      let indices: readonly ([number, number] | undefined)[];
      if (execResult.indices != null) {
        if (offset > 0) {
          const raw = execResult.indices;
          const shifted: ([number, number] | undefined)[] = new Array(raw.length);
          for (let i = 0; i < raw.length; i++) {
            const pair = raw[i];
            shifted[i] = pair != null ? [pair[0] + offset, pair[1] + offset] : undefined;
          }
          indices = shifted;
        } else {
          indices = execResult.indices;
        }
      } else {
        indices = [[start, end]];
      }

      if (emu != null && emu.captureMap != null) {
        indices = remapIndices(indices, emu.captureMap);
      }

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
