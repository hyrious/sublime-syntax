import type { Highlighter } from "../runtime/engine.ts";
import type { ScopeSelector } from "../selector/index.ts";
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

function matchBestRule(
  scopeNames: readonly string[],
  rules: readonly SymbolRule[],
): number {
  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < rules.length; i++) {
    const s = rules[i].selector.score(scopeNames);
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// Streamingly extract symbols from a file using the highlighter's ScopeEvent stream.
export function extractSymbols(
  file: string,
  content: string,
  highlighter: Highlighter,
  rules: readonly SymbolRule[],
  options: IndexFileOptions = {},
): SymbolEntry[] {
  if (rules.length == 0 || content.length == 0) return [];

  const maxLineLength = options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH;
  const scopeTable = highlighter.ir.scopes;
  const entries: SymbolEntry[] = [];

  const rawLines = content.split("\n");
  const linesWithNl: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (raw.length > maxLineLength) {
      linesWithNl.push("\n");
    } else {
      linesWithNl.push(i < rawLines.length - 1 ? raw + "\n" : raw);
    }
  }

  const { lineResults } = highlighter.highlightDocument(linesWithNl);
  const scopeNames: string[] = [];
  const clearNameStack: string[][] = [];

  for (let lineIdx = 0; lineIdx < lineResults.length; lineIdx++) {
    const rawLine = rawLines[lineIdx];
    if (rawLine.length > maxLineLength) continue;

    const lr = lineResults[lineIdx];
    const events = lr.events;

    // Sync reusable scopeNames array from startScopes only on line 0 or after a rewind.
    if (lineIdx == 0) {
      scopeNames.length = 0;
      for (let i = 0; i < lr.startScopes.length; i++) {
        scopeNames.push(scopeTable[lr.startScopes[i]]);
      }
      clearNameStack.length = 0;
      for (let i = 0; i < lr.startClearStack.length; i++) {
        clearNameStack.push(lr.startClearStack[i].map((id) => scopeTable[id]));
      }
    }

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
      const ruleIdx = matchBestRule(scopeNames, rules);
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
        activeScope = scopeNames.length > 0 ? scopeNames[scopeNames.length - 1] : "";
      }
    };

    for (let e = 0; e < events.length; e++) {
      const ev = events[e];
      if (ev.offset > pos) {
        processSegment(pos, ev.offset);
        pos = ev.offset;
      }

      switch (ev.op) {
        case "push":
          for (let j = 0; j < ev.scopes.length; j++) {
            scopeNames.push(scopeTable[ev.scopes[j]]);
          }
          break;
        case "pop":
          if (ev.count > 0) {
            scopeNames.splice(Math.max(0, scopeNames.length - ev.count), ev.count);
          }
          break;
        case "clear":
          if (ev.count == "all") {
            clearNameStack.push(scopeNames.slice());
            scopeNames.length = 0;
          } else {
            const n = Math.min(ev.count, scopeNames.length);
            clearNameStack.push(scopeNames.splice(scopeNames.length - n, n));
          }
          break;
        case "restore": {
          const restored = clearNameStack.pop();
          if (restored != null) {
            for (let j = 0; j < restored.length; j++) {
              scopeNames.push(restored[j]);
            }
          }
          break;
        }
      }
    }

    if (pos < rawLine.length) {
      processSegment(pos, rawLine.length);
    }
    flush();
  }

  return entries;
}

export class MemorySymbolIndex implements SymbolIndex {
  private readonly fileMap = new Map<string, SymbolEntry[]>();
  private readonly exactMap = new Map<string, SymbolBucket>();
  private readonly recencyMap = new Map<string, number>();
  private recencyClock = 0;
  private totalSymbols = 0;

  removeFile(file: string): void {
    const existing = this.fileMap.get(file);
    if (existing == null) return;

    this.fileMap.delete(file);
    this.totalSymbols -= existing.length;

    const touchedNames = new Set<string>();
    for (let i = 0; i < existing.length; i++) {
      touchedNames.add(existing[i].name);
    }

    for (const name of touchedNames) {
      const bucket = this.exactMap.get(name);
      if (bucket == null) continue;
      const filtered = bucket.entries.filter((e) => e.file != file);
      if (filtered.length == 0) {
        this.exactMap.delete(name);
      } else {
        bucket.entries = filtered;
      }
    }
  }

  indexFile(
    file: string,
    content: string,
    highlighter: Highlighter,
    rules: readonly SymbolRule[],
    options?: IndexFileOptions,
  ): SymbolEntry[] {
    this.removeFile(file);
    const entries = extractSymbols(file, content, highlighter, rules, options);
    this.fileMap.set(file, entries);
    this.totalSymbols += entries.length;

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let bucket = this.exactMap.get(entry.name);
      if (bucket == null) {
        bucket = { upperName: entry.name.toUpperCase(), entries: [] };
        this.exactMap.set(entry.name, bucket);
      }
      bucket.entries.push(entry);
    }

    return entries;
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
