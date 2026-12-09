import type { CompiledRegex, EmulatedRegexOptions, RegexId } from "../ir.ts";
import { advanceCodePoint } from "./string.ts";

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

const BACKREF_PLACEHOLDER_RE = /__SUBLIME_BR_(\d+)__/g;
const BACKREF_CACHE_LIMIT = 256;

interface BackrefTemplate {
  readonly parts: readonly string[];
  readonly groups: readonly number[];
  readonly flags: string;
}

function parseBackrefTemplate(re: RegExp): BackrefTemplate | null {
  const source = re.source;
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
  return { parts, groups, flags: re.flags };
}

function escapeRegExpLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class RegexRunner {
  private readonly regexes: RegExp[];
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
      this.backrefTemplates[i] = parseBackrefTemplate(this.regexes[i]);
      const re = this.regexes[i];
      if (re.global && !re.sticky && !this.emulations[i]?.clipSearch && this.backrefTemplates[i] == null) {
        this.cacheable[i] = 1;
      }
    }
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
    const re = this.regexes[regexId];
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

    const tpl = this.backrefTemplates[regexId];
    const slot = regexId * 2 + (skipEmpty ? 1 : 0);
    const canCache = isFullLine && this.cacheable[regexId] == 1;
    if (canCache && this.cacheGeneration[slot] == this.generation && cursor >= this.cacheCursor[slot]) {
      const cached = this.cacheMatch[slot];
      // A global search from an earlier cursor cannot see more than one from a later cursor, so a
      // cached result is only answerable while the new cursor stays at or before its match. Past
      // that point the match is not the earliest one anymore and the regex must run again.
      if (cached == null || cursor <= cached.start) return cached;
    }

    const re = tpl != null ? this.instantiateBackrefRegex(regexId, tpl, backrefs) : this.regexes[regexId];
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
      if (execResult == null || !skipEmpty || execResult[0].length > 0) {
        break;
      }
      const emptyPos = execResult.index + offset;
      searchPos = advanceCodePoint(target, emptyPos);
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

    if (canCache) {
      this.cacheGeneration[slot] = this.generation;
      this.cacheCursor[slot] = cursor;
      this.cacheMatch[slot] = match;
    }
    return match;
  }
}
