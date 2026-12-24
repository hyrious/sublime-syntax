import type { CompiledRegex, EmulatedRegexOptions, RegexId } from "../ir.ts";
import { advanceCodePoint } from "./string.ts";

export interface RegexMatch {
  readonly start: number;
  readonly end: number;
  readonly indices: readonly ([number, number] | undefined)[];
}

export type PackedRegex = readonly [string, string, (EmulatedRegexOptions | null)?, 1?];
export type RuntimeRegexEntry = CompiledRegex | RegExp | PackedRegex;

interface CaptureRule {
  hidden?: boolean;
  transferTo?: number;
}

interface EmulationState {
  readonly clipSearch: boolean;
  readonly captureMap: Map<number, CaptureRule> | null;
}

// Capture mapping and remapIndices follow EmulatedRegExp from oniguruma-to-es.
// See LICENSE.md for Steven Levithan's MIT license.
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

const BACKREF_PLACEHOLDER_RE = /__SUBLIME_BR_(\d+)__/g;
const BACKREF_CACHE_LIMIT = 256;

interface BackrefTemplate {
  readonly parts: readonly string[];
  readonly groups: readonly number[];
  readonly flags: string;
}

function parseBackrefTemplate(source: string, flags: string): BackrefTemplate | null {
  if (!source.includes("__SUBLIME_BR_")) return null;
  const parts: string[] = [];
  const groups: number[] = [];
  BACKREF_PLACEHOLDER_RE.lastIndex = 0;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BACKREF_PLACEHOLDER_RE.exec(source)) != null) {
    parts.push(source.slice(lastIndex, m.index));
    groups.push(Number(m[1]));
    lastIndex = BACKREF_PLACEHOLDER_RE.lastIndex;
  }
  if (groups.length == 0) return null;
  parts.push(source.slice(lastIndex));
  return { parts, groups, flags };
}

function escapeRegExpLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitsPair(text: string, pos: number): boolean {
  return (text.charCodeAt(pos) & 0xfc00) == 0xdc00 &&
    (text.charCodeAt(pos - 1) & 0xfc00) == 0xd800;
}

export class RegexRunner {
  private readonly regexes: (RegExp | undefined)[];
  private readonly compiled: readonly RuntimeRegexEntry[];
  private readonly emulations: (EmulationState | null)[];
  private readonly anchored: Uint8Array;
  private readonly backrefTemplates: (BackrefTemplate | null)[];
  private readonly backrefCache = new Map<string, RegExp>();
  // Only origin-independent searches are cacheable: `\G` clip emulation and sticky regexes answer
  // differently from different cursors, and dynamic backreferences depend on caller-provided captures.
  private readonly cacheable: Uint8Array;
  private readonly cacheGeneration: Uint32Array;
  private readonly cacheCursor: Int32Array;
  private readonly cacheMatch: (RegexMatch | null)[];
  private generation = 0;

  constructor(compiled: readonly RuntimeRegexEntry[]) {
    const n = compiled.length;
    this.compiled = compiled;
    this.regexes = new Array(n);
    this.emulations = new Array(n);
    this.anchored = new Uint8Array(n);
    this.backrefTemplates = new Array(n);
    this.cacheable = new Uint8Array(n);
    // One slot per (regex, skipEmpty) pair: an empty-match skip changes the result, so the two
    // search modes of the same regex must not share a slot.
    this.cacheGeneration = new Uint32Array(n * 2);
    this.cacheCursor = new Int32Array(n * 2);
    this.cacheMatch = new Array(n * 2).fill(null);

    for (let i = 0; i < n; i++) {
      const entry = compiled[i];
      const source = "source" in entry ? entry.source : entry[0];
      const flags = "flags" in entry ? entry.flags : entry[1];
      if (entry instanceof RegExp) {
        this.regexes[i] = entry;
        this.emulations[i] = null;
      } else {
        const options = "source" in entry ? entry.options : entry[2];
        this.emulations[i] = options ? buildEmulationState(options) : null;
        this.anchored[i] = Number(("source" in entry ? entry.anchoredAtLineStart : entry[3]) ?? 0);
      }
      this.backrefTemplates[i] = parseBackrefTemplate(source, flags);
      if (flags.includes("g") && !flags.includes("y") && !this.emulations[i]?.clipSearch && this.backrefTemplates[i] == null) {
        this.cacheable[i] = 1;
      }
    }
  }

  private compile(id: number): RegExp {
    const entry = this.compiled[id];
    const re = "source" in entry ? new RegExp(entry.source, entry.flags) : new RegExp(entry[0], entry[1]);
    this.regexes[id] = re;
    return re;
  }

  // Invalidate the previous line's cached searches. Rewinding within a line must not call this:
  // the validity check in `search` already rejects cursors before the original one.
  beginLine(): void {
    this.generation++;
    if (this.generation > 0xffffffff) {
      this.cacheGeneration.fill(0);
      this.generation = 1;
    }
  }

  isBackrefRegex(regexId: RegexId): boolean {
    return this.backrefTemplates[regexId] != null;
  }

  private instantiateBackrefRegex(
    regexId: RegexId,
    tpl: BackrefTemplate,
    backrefs: readonly (string | undefined)[] | undefined,
  ): RegExp {
    let key = String(regexId);
    for (let i = 0; i < tpl.groups.length; i++) {
      const val = backrefs?.[tpl.groups[i]];
      key += "\0" + (val ?? "\x01");
    }
    const cached = this.backrefCache.get(key);
    if (cached != null) return cached;

    let source = tpl.parts[0];
    for (let i = 0; i < tpl.groups.length; i++) {
      const val = backrefs?.[tpl.groups[i]];
      source += val == null ? "(?!)" : escapeRegExpLiteral(val);
      source += tpl.parts[i + 1];
    }
    const compiled = new RegExp(source, tpl.flags);
    if (this.backrefCache.size >= BACKREF_CACHE_LIMIT) {
      this.backrefCache.clear();
    }
    this.backrefCache.set(key, compiled);
    return compiled;
  }

  // Test whether `regexId` matches anywhere in `target` (used for `first_line_match`).
  test(regexId: RegexId, target: string): boolean {
    const re = this.regexes[regexId] ?? this.compile(regexId);
    re.lastIndex = 0;
    return re.exec(target) != null;
  }

  // Search for the earliest match of `regexId` in `target` at or after `cursor`.
  // Pass `isFullLine` only when `target` is the whole line; slices bypass the per-line cache.
  // When `skipEmpty` is true (patterns with no action), zero-width matches are skipped so they
  // cannot shadow subsequent non-empty patterns at the same position.
  search(
    regexId: RegexId,
    target: string,
    cursor: number,
    isFullLine: boolean,
    backrefs: readonly (string | undefined)[] | undefined,
    skipEmpty = false,
  ): RegexMatch | null {
    if (cursor > 0 && this.anchored[regexId] == 1) {
      return null;
    }

    const slot = regexId * 2 + (skipEmpty ? 1 : 0);
    const canCache = isFullLine && this.cacheable[regexId] == 1;
    if (canCache && this.cacheGeneration[slot] == this.generation && cursor >= this.cacheCursor[slot]) {
      const cached = this.cacheMatch[slot];
      // A global search from an earlier cursor cannot see more than one from a later cursor, so a
      // cached result is only answerable while the new cursor stays at or before its match. Past
      // that point the match is not the earliest one anymore and the regex must run again.
      if (cached == null || cursor <= cached.start) return cached;
    }

    const match = this.execute(regexId, target, cursor, backrefs, skipEmpty);
    if (canCache) {
      this.cacheGeneration[slot] = this.generation;
      this.cacheCursor[slot] = cursor;
      this.cacheMatch[slot] = match;
    }
    return match;
  }

  private execute(
    regexId: RegexId,
    target: string,
    cursor: number,
    backrefs: readonly (string | undefined)[] | undefined,
    skipEmpty: boolean,
  ): RegexMatch | null {
    const tpl = this.backrefTemplates[regexId];
    const re = tpl != null ? this.instantiateBackrefRegex(regexId, tpl, backrefs) : this.regexes[regexId] ?? this.compile(regexId);
    const emu = this.emulations[regexId];

    type ExecWithIndices = (RegExpExecArray & { indices?: ([number, number] | undefined)[] }) | null;
    let execResult: ExecWithIndices = null;
    let offset = 0;
    let searchPos = cursor;

    while (searchPos <= target.length) {
      if (emu != null && emu.clipSearch && searchPos > 0) {
        re.lastIndex = 0;
        offset = searchPos;
        execResult = re.exec(target.slice(searchPos)) as ExecWithIndices;
      } else {
        re.lastIndex = searchPos;
        offset = 0;
        execResult = re.exec(target) as ExecWithIndices;
      }
      if (execResult == null) break;
      const start = execResult.index + offset;
      // A negative lookahead can succeed between surrogates. Starting another
      // Unicode search there can rewind to the high surrogate and loop forever.
      if (start < searchPos || splitsPair(target, start)) {
        searchPos = Math.max(searchPos, start) + 1;
      } else if (skipEmpty && !execResult[0].length) {
        searchPos = advanceCodePoint(target, start);
      } else {
        break;
      }
      execResult = null;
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

    return match;
  }
}
