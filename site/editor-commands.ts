import { fuzzyMatchScore, type SymbolEntry } from "../src/core.ts";

export type SearchMode = "files" | "local" | "global";
type Command = SearchMode | "format" | "inspect" | "new" | "close" | "rename" | "previous" | "next";

type Key = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export function editorCommand(event: Key, mac: boolean): Command | undefined {
  const { ctrlKey: ctrl, metaKey: meta, shiftKey: shift, altKey: alt } = event;
  const key = event.key.toLowerCase();
  if (shift && alt && !ctrl && !meta && (key === "f" || event.code === "KeyF")) return "format";
  if (key === "p" || event.code === "KeyP") {
    if (ctrl && !meta && shift && (mac || alt)) return "inspect";
    if (mac && meta && alt && !ctrl && !shift) return "inspect";
  }
  if (ctrl && !meta && !alt) {
    if (key === "tab") return shift ? "previous" : "next";
    if (key === "pageup") return "previous";
    if (key === "pagedown") return "next";
  }
  if (!ctrl && !meta && !shift && !alt && key === "f2") return "rename";
  if (alt || (mac ? !meta || ctrl : !ctrl || meta)) return;
  if (key === "r") return shift ? "global" : "local";
  if (shift && key === "o") return "local";
  if (shift) return;
  if (key === "s") return "format";
  if (key === "t") return "global";
  if (key === "p") return "files";
  if (key === "n") return "new";
  if (key === "w") return "close";
}

// Some grammars use the preferences file name as the symbol kind.
export function symbolKindLabel(kind: string | undefined): string {
  if (!kind || /^(?:Indexed )?Symbol (?:List|Index)\b/.test(kind)) return "symbol";
  return kind;
}

export interface SearchFile {
  name: string;
  symbols: readonly SymbolEntry[];
}

interface Target<T> {
  file: T;
  name: string;
  symbol?: SymbolEntry;
  score: number;
}

export function searchEditor<T extends SearchFile>(files: readonly T[], active: T, mode: SearchMode, query: string): Target<T>[] {
  const pattern = query.trim().toUpperCase();
  const matches: Target<T>[] = [];
  function add(file: T, name: string, symbol?: SymbolEntry): void {
    const score = pattern ? fuzzyMatchScore(pattern, name, name.toUpperCase()) : 0;
    if (score > -Infinity) matches.push({ file, name, symbol, score });
  }
  for (const file of files) {
    if (mode === "files") add(file, file.name);
    else if (mode === "global" || file === active) {
      for (const symbol of file.symbols) add(file, symbol.name, symbol);
    }
  }
  if (pattern) matches.sort((a, b) => b.score - a.score);
  return matches;
}
