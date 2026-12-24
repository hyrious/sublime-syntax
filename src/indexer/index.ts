import { applySingleScopeEvent, editDocument, type DocumentHighlightResult, type Highlighter, type LineEdit } from "../runtime/engine.ts";
import { isSelectorCandidate, type ScopeSelector } from "../selector/eval.ts";
import { fuzzyMatchScore } from "./fuzzy.ts";

export interface SymbolTransformation {
  readonly pattern: RegExp;
  readonly replacement: string;
}

export interface SymbolRule {
  readonly selector: ScopeSelector;
  readonly kind?: string;
  readonly transformations?: readonly SymbolTransformation[];
}

export interface SymbolEntry {
  readonly name: string;
  readonly file: string;
  // 1-based line number.
  readonly line: number;
  // 0-based start column.
  readonly column: number;
  // 0-based end column (exclusive).
  readonly endColumn: number;
  readonly kind: string | undefined;
  readonly scope: string;
}

export interface IndexFileOptions {
  // Skip lines longer than this threshold (default: 10000).
  readonly maxLineLength?: number;
  // Keep line results for later edits. Bulk indexing disables this by default.
  readonly incremental?: boolean;
}

export interface SymbolIndexStats {
  readonly fileCount: number;
  readonly symbolCount: number;
  readonly uniqueSymbols: number;
}

export interface SymbolIndex {
  indexFile(
    file: string,
    content: string,
    highlighter: Highlighter,
    rules: readonly SymbolRule[],
    options?: IndexFileOptions,
  ): SymbolEntry[];
  editFile(file: string, edit: LineEdit): SymbolEntry[];
  document(file: string): DocumentHighlightResult | undefined;
  removeFile(file: string): void;
  lookup(symbol: string): readonly SymbolEntry[];
  // Record a user selection to boost recently chosen symbols in subsequent searches.
  recordSelection(symbol: string): void;
  search(query: string, limit?: number): readonly SymbolEntry[];
  stats(): SymbolIndexStats;
}

interface SymbolBucket {
  readonly upperName: string;
  entries: SymbolEntry[];
}

interface ScoredEntry {
  readonly score: number;
  readonly entry: SymbolEntry;
}

const DEFAULT_MAX_LINE_LENGTH = 10_000;
const RECENCY_MAX_BONUS = 50;
const RECENCY_WINDOW = 50;

function applyTransformations(
  rawText: string,
  transformations?: readonly SymbolTransformation[],
): string {
  let text = rawText;
  if (transformations != null) {
    for (let i = 0; i < transformations.length; i++) {
      const t = transformations[i];
      text = text.replace(t.pattern, t.replacement);
    }
  }
  return text.trim();
}

function candidateMask(scope: string, rules: readonly SymbolRule[]): number {
  let mask = 0;
  for (let i = 0; i < rules.length; i++) {
    const ast = rules[i].selector.ast;
    if (!ast || isSelectorCandidate(ast, scope)) mask |= 1 << i;
  }
  return mask;
}

function matchBestRule(
  scopeNames: readonly string[],
  rules: readonly SymbolRule[],
  candidates: number,
): number {
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < rules.length; i++) {
    if (!(candidates & (1 << i))) continue;
    const s = rules[i].selector.score(scopeNames);
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  return bestIdx;
}

interface IndexedFile {
  readonly maxLineLength: number;
  readonly entries: SymbolEntry[];
  readonly document: DocumentHighlightResult | undefined;
  readonly rules: readonly SymbolRule[];
}

export function extractSymbols(
  file: string,
  content: string,
  highlighter: Highlighter,
  rules: readonly SymbolRule[],
  options: IndexFileOptions = {},
): SymbolEntry[] {
  if (rules.length == 0 || content.length == 0) return [];
  return scanFile(file, content, highlighter, rules, options).entries;
}

function scanFile(
  file: string,
  content: string,
  highlighter: Highlighter,
  rules: readonly SymbolRule[],
  options: IndexFileOptions,
  previous?: IndexedFile,
): IndexedFile {
  const maxLineLength = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > maxLineLength) lines[i] = "";
    if (i < lines.length - 1) lines[i] += "\n";
  }
  const old = previous?.rules === rules && previous.document?.highlighter === highlighter
    ? previous.document : undefined;
  const document = highlighter.highlightDocument(lines, old);
  const entries = collectSymbols(file, document, rules, old ? previous : undefined);
  return { entries, document: options.incremental === false ? undefined : document, rules, maxLineLength };
}

// Document ranges are zero-based. Symbol lines are one-based.
function firstSymbol(entries: SymbolEntry[], line: number): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].line <= line) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function collectSymbols(
  file: string,
  document: DocumentHighlightResult,
  rules: readonly SymbolRule[],
  previous?: IndexedFile,
): SymbolEntry[] {
  if (!rules.length) return [];
  const { from, to, lineResults, lines, highlighter } = document;
  const old = previous?.document;
  const delta = lines.length - (old?.lines.length ?? 0);
  const entries: SymbolEntry[] = [];
  const prior = previous?.entries ?? [];

  const scopeTable = highlighter.ir.scopes;
  const masks: number[] = [];
  const scopes = lineResults[from]?.startScopes.slice() ?? [];
  const clearStack = lineResults[from]?.startClearStack.slice() ?? [];
  for (let lineIdx = from; lineIdx < to; lineIdx++) {
    const line = lines[lineIdx];
    const rawLine = line.endsWith("\n") ? line.slice(0, -1) : line;
    const lr = lineResults[lineIdx];
    const events = lr.events;
    let pos = 0;
    let activeRuleIdx = -1;
    let activeStart = 0;
    let activeEnd = 0;
    let activeScope = "";

    const flush = () => {
      if (activeRuleIdx == -1 || activeEnd <= activeStart) return;
      const rule = rules[activeRuleIdx];
      const clampedEnd = Math.min(activeEnd, rawLine.length);
      if (clampedEnd > activeStart) {
        const rawText = rawLine.slice(activeStart, clampedEnd);
        const name = applyTransformations(rawText, rule.transformations);
        if (name.length > 0) {
          entries.push({
            name,
            file,
            line: lineIdx + 1,
            column: activeStart,
            endColumn: clampedEnd,
            kind: rule.kind,
            scope: activeScope,
          });
        }
      }
      activeRuleIdx = -1;
    };

    const processSegment = (segStart: number, segEnd: number) => {
      if (segEnd <= segStart) return;
      // Rules sharing a bit when there are more than 32 only cause extra checks.
      let candidates = scopes.length ? 0 : -1;
      for (const id of scopes) {
        candidates |= masks[id] ??= candidateMask(scopeTable[id], rules);
      }
      const ruleIdx = candidates ? matchBestRule(scopes.map((id) => scopeTable[id]), rules, candidates) : -1;
      if (ruleIdx == -1) {
        flush();
        return;
      }
      if (ruleIdx == activeRuleIdx && segStart == activeEnd) {
        activeEnd = segEnd;
      } else {
        flush();
        activeRuleIdx = ruleIdx;
        activeStart = segStart;
        activeEnd = segEnd;
        activeScope = scopes.length ? scopeTable[scopes[scopes.length - 1]] : "";
      }
    };

    for (let e = 0; e < events.length; e++) {
      const ev = events[e];
      if (ev.offset > pos) {
        processSegment(pos, ev.offset);
        pos = ev.offset;
      }

      applySingleScopeEvent(ev, scopes, clearStack);
    }

    if (pos < rawLine.length) {
      processSegment(pos, rawLine.length);
    }
    flush();
  }

  if (!prior.length) return entries;
  const start = firstSymbol(prior, from);
  const end = firstSymbol(prior, to - delta);
  if (!delta && end - start == entries.length) {
    const result = prior.slice();
    for (let i = 0; i < entries.length; i++) result[start + i] = entries[i];
    return result;
  }
  const result = prior.slice(0, start).concat(entries);
  for (let i = end; i < prior.length; i++) {
    const entry = prior[i];
    result.push(delta ? { ...entry, line: entry.line + delta } : entry);
  }
  return result;
}

export class MemorySymbolIndex implements SymbolIndex {
  private readonly fileMap = new Map<string, IndexedFile>();
  private readonly exactMap = new Map<string, SymbolBucket>();
  private readonly recencyMap = new Map<string, number>();
  private recencyClock = 0;
  private totalSymbols = 0;

  document(file: string): DocumentHighlightResult | undefined {
    return this.fileMap.get(file)?.document;
  }

  removeFile(file: string): void {
    this.replace(file, undefined);
  }

  indexFile(
    file: string,
    content: string,
    highlighter: Highlighter,
    rules: readonly SymbolRule[],
    options: IndexFileOptions = {},
  ): SymbolEntry[] {
    const next = scanFile(file, content, highlighter, rules, options, this.fileMap.get(file));
    this.replace(file, next);
    return next.entries;
  }

  editFile(file: string, edit: LineEdit): SymbolEntry[] {
    const previous = this.fileMap.get(file);
    if (!previous?.document) throw new Error(`No cached document for ${file}`);
    const { rules, maxLineLength } = previous;
    const document = editDocument(previous.document, edit, maxLineLength);
    const entries = collectSymbols(file, document, rules, previous);
    this.replace(file, { entries, document, rules, maxLineLength });
    return entries;
  }

  private replace(file: string, next: IndexedFile | undefined): void {
    const previous = this.fileMap.get(file);
    const old = previous?.entries ?? [];
    const entries = next?.entries ?? [];
    if (next) this.fileMap.set(file, next);
    else this.fileMap.delete(file);
    this.totalSymbols += entries.length - old.length;

    const start = firstSymbol(old, next?.document?.from ?? 0);
    const end = next?.document && previous?.document?.lines.length == next.document.lines.length
      ? firstSymbol(old, next.document.to) : old.length;
    const delta = entries.length - old.length;
    if (start == end && !delta) return;

    // The affected range spans whole lines, including any renumbered suffix.
    if (start < end) {
      const first = old[start].line;
      const last = old[end - 1].line;
      const touched = new Set<string>();
      for (let i = start; i < end; i++) touched.add(old[i].name);
      for (const name of touched) {
        const bucket = this.exactMap.get(name)!;
        bucket.entries = bucket.entries.filter((e) => e.file != file || e.line < first || e.line > last);
        if (!bucket.entries.length) this.exactMap.delete(name);
      }
    }
    for (let i = start; i < end + delta; i++) {
      const entry = entries[i];
      let bucket = this.exactMap.get(entry.name);
      if (!bucket) {
        bucket = { upperName: entry.name.toUpperCase(), entries: [] };
        this.exactMap.set(entry.name, bucket);
      }
      const hits = bucket.entries;
      const at = end < old.length ? hits.findIndex((e) => e.file == file && e.line > entry.line) : -1;
      if (at < 0) hits.push(entry);
      else hits.splice(at, 0, entry);
    }
  }

  lookup(symbol: string): readonly SymbolEntry[] {
    const bucket = this.exactMap.get(symbol);
    return bucket != null ? bucket.entries : [];
  }

  recordSelection(symbol: string): void {
    this.recencyClock++;
    this.recencyMap.set(symbol, this.recencyClock);
  }

  search(query: string, limit = 50): readonly SymbolEntry[] {
    const trimmed = query.trim();
    if (trimmed.length == 0) return [];
    const upperQuery = trimmed.toUpperCase();

    const scored: ScoredEntry[] = [];
    for (const [name, bucket] of this.exactMap) {
      let s = fuzzyMatchScore(upperQuery, name, bucket.upperName);
      if (s == -Infinity) continue;

      const lastTick = this.recencyMap.get(name);
      if (lastTick != null) {
        const age = this.recencyClock - lastTick;
        if (age < RECENCY_WINDOW) {
          s += RECENCY_MAX_BONUS - age;
        }
      }

      for (let i = 0; i < bucket.entries.length; i++) {
        scored.push({ score: s, entry: bucket.entries[i] });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
    const end = scored.length < limit ? scored.length : limit;
    const out: SymbolEntry[] = [];
    for (let i = 0; i < end; i++) {
      out.push(scored[i].entry);
    }
    return out;
  }

  stats(): SymbolIndexStats {
    return {
      fileCount: this.fileMap.size,
      symbolCount: this.totalSymbols,
      uniqueSymbols: this.exactMap.size,
    };
  }
}

export function createSymbolIndex(): SymbolIndex {
  return new MemorySymbolIndex();
}

export { fuzzyMatchScore } from "./fuzzy.ts";
export { parseSymbolTransformations, parseTmPreferences } from "./preferences.ts";
