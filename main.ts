import { compileSyntax, parseTmPreferences } from "./src/compiler/index.ts";
import {
  applyScopeEvents,
  createHighlighter,
  createSymbolIndex,
  parseSelector,
  type Highlighter,
  type LineHighlightEntry,
  type PositionInspection,
  type ScopeSelector,
  type SymbolEntry,
  type SymbolRule,
} from "./src/core.ts";

import goSyntaxRaw from "./test/fixtures/packages/Go/Go.sublime-syntax?raw";
import jsonSyntaxRaw from "./test/fixtures/packages/JSON/JSON.sublime-syntax?raw";
import jsPlainSyntaxRaw from "./test/fixtures/packages/JavaScript/JavaScript (Plain).sublime-syntax?raw";
import tsPlainSyntaxRaw from "./test/fixtures/packages/JavaScript/TypeScript (Plain).sublime-syntax?raw";
import tsSyntaxRaw from "./test/fixtures/packages/JavaScript/TypeScript.sublime-syntax?raw";
import jsRegexSyntaxRaw from "./test/fixtures/packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax?raw";
import jsSymbolListRaw from "./test/fixtures/packages/JavaScript/Symbol List.tmPreferences?raw";

const MARKDOWN_SYNTAX = `
%YAML 1.2
---
name: Markdown
scope: text.html.markdown
version: 2

contexts:
  main:
    - match: '^(#{1,6})\\s+(.+)$'
      captures:
        1: punctuation.definition.heading.markdown
        2: entity.name.section.markdown

    - match: '^\`\`\`go\\s*$'
      scope: punctuation.definition.raw.code-fence.begin.markdown
      embed: scope:source.go
      embed_scope: markup.raw.code-fence.go.markdown
      escape: '^\`\`\`\\s*$'
      escape_captures:
        0: punctuation.definition.raw.code-fence.end.markdown

    - match: '^\`\`\`(?:ts|typescript)\\s*$'
      scope: punctuation.definition.raw.code-fence.begin.markdown
      embed: scope:source.ts
      embed_scope: markup.raw.code-fence.ts.markdown
      escape: '^\`\`\`\\s*$'
      escape_captures:
        0: punctuation.definition.raw.code-fence.end.markdown

    - match: '\`[^\`]+\`'
      scope: markup.raw.inline.markdown

    - match: '\\*\\*[^*]+\\*\\*'
      scope: markup.bold.markdown
`;

const TS_FILES: Record<string, string> = {
  "Packages/JavaScript/JavaScript (Plain).sublime-syntax": jsPlainSyntaxRaw,
  "Packages/JavaScript/TypeScript (Plain).sublime-syntax": tsPlainSyntaxRaw,
  "Packages/JavaScript/TypeScript.sublime-syntax": tsSyntaxRaw,
  "Packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax": jsRegexSyntaxRaw,
};

const officialTsInterfaceRule = parseTmPreferences(jsSymbolListRaw, "interface");
const TS_RULES: SymbolRule[] = [
  { selector: parseSelector("source.ts entity.name.function - comment"), kind: "fn" },
  { selector: parseSelector("source.ts entity.name.class - comment"), kind: "class" },
  { selector: parseSelector("source.ts entity.name.type - comment"), kind: "type" },
  ...(officialTsInterfaceRule != null ? [officialTsInterfaceRule] : []),
];

const GO_RULES: SymbolRule[] = [
  { selector: parseSelector("source.go entity.name.function - comment"), kind: "fn" },
  { selector: parseSelector("source.go entity.name.type - comment"), kind: "type" },
];

const JSON_RULES: SymbolRule[] = [
  {
    selector: parseSelector("source.json meta.mapping.key string.quoted - punctuation"),
    kind: "key",
  },
];

interface PresetConfig {
  readonly entry: string;
  readonly files: Record<string, string>;
  readonly rules: readonly SymbolRule[];
  readonly sample: string;
}

const PRESETS: Record<string, PresetConfig> = {
  ts: {
    entry: "Packages/JavaScript/TypeScript.sublime-syntax",
    files: TS_FILES,
    rules: TS_RULES,
    sample: `// Rendered with official SublimeHQ/Packages TypeScript.sublime-syntax
export interface CacheOptions<T> {
  readonly capacity: number;
  readonly onEvict?: (key: string, value: T) => void;
}

export type CacheKey = string | number;

export class LruCache<T> {
  private readonly store = new Map<CacheKey, T>();
  private readonly capacity: number;

  constructor(options: CacheOptions<T>) {
    this.capacity = options.capacity;
  }

  get(key: CacheKey): T | undefined {
    const val = this.store.get(key);
    if (val != null) {
      this.store.delete(key);
      this.store.set(key, val);
    }
    return val;
  }

  set(key: CacheKey, value: T): void {
    const pattern = /^[a-z0-9_-]+$/i;
    if (typeof key == "string" && !pattern.test(key)) {
      throw new Error(\`Invalid cache key: \${key}\`);
    }
    this.store.set(key, value);
  }
}

export async function createCache<T>(capacity = 128): Promise<LruCache<T>> {
  return new LruCache<T>({ capacity });
}
`,
  },
  go: {
    entry: "Packages/Go/Go.sublime-syntax",
    files: { "Packages/Go/Go.sublime-syntax": goSyntaxRaw },
    rules: GO_RULES,
    sample: `package server

import "fmt"

// HttpServer handles incoming RPC requests (rendered with official Go.sublime-syntax).
type HttpServer[T any] struct {
	port int
	host string
	data T
}

type Handler interface {
	Serve(path string) error
}

func NewServer[T any](host string, port int, data T) *HttpServer[T] {
	return &HttpServer[T]{host: host, port: port, data: data}
}

func (s *HttpServer[T]) ListenAndServe() error {
	/* Multi-line block comment:
	   func NotAFunction() {}
	*/
	msg := fmt.Sprintf("listening on %s:%d\\n", s.host, s.port)
	if s.port <= 0 {
		return fmt.Errorf("invalid port: %s", msg)
	}
	return nil
}
`,
  },
  json: {
    entry: "Packages/JSON/JSON.sublime-syntax",
    files: { "Packages/JSON/JSON.sublime-syntax": jsonSyntaxRaw },
    rules: JSON_RULES,
    sample: `{
  // Rendered with official SublimeHQ/Packages JSON.sublime-syntax
  "name": "@hyrious/sublime-syntax",
  "version": "0.1.0",
  "features": [
    "version-2-state-machine",
    "cross-line-branch-fail",
    "streaming-symbol-index"
  ],
  "metrics": {
    "gzipKb": 60.4,
    "wasmRequired": false,
    "escapeTest": "line1\\n\\u0041"
  }
}
`,
  },
  markdown: {
    entry: "Packages/Markdown/Markdown.sublime-syntax",
    files: {
      "Packages/Markdown/Markdown.sublime-syntax": MARKDOWN_SYNTAX,
      "Packages/Go/Go.sublime-syntax": goSyntaxRaw,
      ...TS_FILES,
    },
    rules: [
      { selector: parseSelector("entity.name.section.markdown"), kind: "h" },
      ...GO_RULES,
      ...TS_RULES,
    ],
    sample: `# Official Sublime Syntax Embed Demo

This **Markdown** document embeds official \`TypeScript\` and \`Go\` grammars via \`embed\` / \`escape\`.

## TypeScript Client

\`\`\`ts
export interface RpcClient {
  call<T>(method: string, params: unknown): Promise<T>;
}

export function connectClient(endpoint: string): RpcClient {
  return {
    async call<T>(method: string, params: unknown): Promise<T> {
      const res = await fetch(\`\${endpoint}/\${method}\`, {
        method: "POST",
        body: JSON.stringify(params),
      });
      return res.json() as Promise<T>;
    },
  };
}
\`\`\`

## Go Server

\`\`\`go
type Router struct {
	prefix string
}

func (r *Router) HandleRoute(path string) bool {
	return len(path) > 0
}
\`\`\`
`,
  },
};

// Minimal Sublime-style color scheme powered by our ScopeSelector.
const THEME_RULES: { readonly selector: ScopeSelector; readonly color: string; readonly style?: string }[] = [
  { selector: parseSelector("comment"), color: "#6c7689", style: "italic" },
  { selector: parseSelector("string"), color: "#a3be8c" },
  { selector: parseSelector("string.regexp"), color: "#ebcb8b" },
  { selector: parseSelector("constant.character.escape, constant.other.placeholder"), color: "#d08770" },
  { selector: parseSelector("constant.numeric, constant.language"), color: "#b48ead" },
  { selector: parseSelector("keyword, storage.type, storage.modifier"), color: "#81a1c1" },
  { selector: parseSelector("keyword.operator"), color: "#88c0d0" },
  { selector: parseSelector("entity.name.function, variable.function, support.function"), color: "#88c0d0" },
  { selector: parseSelector("entity.name.type, entity.name.class, entity.name.interface, support.type, support.class"), color: "#ebcb8b" },
  { selector: parseSelector("variable.parameter"), color: "#d8dee9", style: "italic" },
  { selector: parseSelector("meta.mapping.key string.quoted"), color: "#88c0d0" },
  { selector: parseSelector("entity.name.section"), color: "#88c0d0", style: "bold" },
  { selector: parseSelector("markup.raw.inline"), color: "#a3be8c" },
  { selector: parseSelector("markup.bold"), color: "#eceff4", style: "bold" },
  { selector: parseSelector("punctuation.definition.raw, punctuation.definition.heading"), color: "#d08770" },
  { selector: parseSelector("invalid.illegal"), color: "#bf616a" },
];

function styleForScopes(scopeNames: readonly string[]): { color?: string; style?: string } {
  let bestScore = 0;
  let best: { color?: string; style?: string } = {};
  for (let i = 0; i < THEME_RULES.length; i++) {
    const rule = THEME_RULES[i];
    const s = rule.selector.score(scopeNames);
    if (s > bestScore) {
      bestScore = s;
      best = { color: rule.color, style: rule.style };
    }
  }
  return best;
}

const presetEl = document.getElementById("preset") as HTMLSelectElement;
const resetEl = document.getElementById("reset") as HTMLButtonElement;
const grammarFileEl = document.getElementById("grammar-file") as HTMLSelectElement;
const grammarEl = document.getElementById("grammar") as HTMLTextAreaElement;
const grammarErrorEl = document.getElementById("grammar-error") as HTMLDivElement;
const gutterEl = document.getElementById("gutter") as HTMLDivElement;
const backdropEl = document.getElementById("backdrop") as HTMLDivElement;
const backdropContentEl = document.getElementById("backdrop-content") as HTMLDivElement;
const editorEl = document.getElementById("editor") as HTMLTextAreaElement;
const symbolsEl = document.getElementById("symbols") as HTMLUListElement;
const symCountEl = document.getElementById("sym-count") as HTMLSpanElement;
const symSearchEl = document.getElementById("sym-search") as HTMLInputElement;
const metricsEl = document.getElementById("metrics") as HTMLSpanElement;
const inspectEmptyEl = document.getElementById("inspect-empty") as HTMLDivElement;
const inspectContentEl = document.getElementById("inspect-content") as HTMLDivElement;
const inspectLocEl = document.getElementById("inspect-loc") as HTMLDivElement;
const inspectScopesEl = document.getElementById("inspect-scopes") as HTMLDivElement;
const inspectContextsEl = document.getElementById("inspect-contexts") as HTMLDivElement;

const LINE_HEIGHT = 20;
const EDITOR_PADDING_TOP = 12;

const highlighterCache = new Map<string, { highlighter: Highlighter; compileMs: number }>();
let currentEntry = "";
let currentFiles: Record<string, string> = {};
let currentGrammarFile = "";
let currentHighlighter: Highlighter;
let currentCompileMs = 0;
let currentRules: readonly SymbolRule[] = [];
const symbolIndex = createSymbolIndex();
let allSymbols: SymbolEntry[] = [];
let lastLinesWithNl: string[] = [];
let lastLineResults: LineHighlightEntry[] = [];
let activeLine = -1;
let hoveredTok: HTMLElement | null = null;
let lastInspectedKey = "";
let compileTimer: number | undefined;

function shortFileName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

function setGrammarError(err: unknown) {
  if (err == null) {
    grammarErrorEl.hidden = true;
    grammarErrorEl.textContent = "";
  } else {
    grammarErrorEl.hidden = false;
    grammarErrorEl.textContent = err instanceof Error ? err.message : String(err);
  }
}

function compileCurrentGrammar(): boolean {
  try {
    const t0 = performance.now();
    const ir = compileSyntax({
      entry: currentEntry,
      files: currentFiles,
      allowVersion1AsV2: true,
    });
    currentCompileMs = performance.now() - t0;
    currentHighlighter = createHighlighter(ir);
    setGrammarError(null);
    return true;
  } catch (err) {
    setGrammarError(err);
    return false;
  }
}

function populateGrammarFiles(entry: string, files: Record<string, string>) {
  grammarFileEl.innerHTML = "";
  const paths = Object.keys(files);
  // Put entry file first
  paths.sort((a, b) => (a == entry ? -1 : b == entry ? 1 : a.localeCompare(b)));
  for (const p of paths) {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p == entry ? `${shortFileName(p)} (entry)` : shortFileName(p);
    opt.title = p;
    grammarFileEl.appendChild(opt);
  }
  currentGrammarFile = entry;
  grammarFileEl.value = entry;
  grammarEl.value = currentFiles[entry] ?? "";
  grammarEl.scrollTop = 0;
  grammarEl.scrollLeft = 0;
}

function loadPreset(key: string) {
  window.clearTimeout(compileTimer);
  const preset = PRESETS[key];
  currentEntry = preset.entry;
  currentFiles = { ...preset.files };
  currentRules = preset.rules;
  populateGrammarFiles(currentEntry, currentFiles);
  setGrammarError(null);

  let cached = highlighterCache.get(key);
  if (cached == null) {
    const t0 = performance.now();
    const ir = compileSyntax({
      entry: preset.entry,
      files: preset.files,
      allowVersion1AsV2: true,
    });
    const compileMs = performance.now() - t0;
    cached = { highlighter: createHighlighter(ir), compileMs };
    highlighterCache.set(key, cached);
  }

  currentHighlighter = cached.highlighter;
  currentCompileMs = cached.compileMs;
  editorEl.value = preset.sample;
  editorEl.scrollTop = 0;
  editorEl.scrollLeft = 0;
  symSearchEl.value = "";
  activeLine = -1;
  clearInspection();
  renderAll();
}

function syncScroll() {
  backdropEl.scrollTop = editorEl.scrollTop;
  backdropEl.scrollLeft = editorEl.scrollLeft;
  gutterEl.scrollTop = editorEl.scrollTop;
}

function updateActiveLineUI() {
  const gutterLines = gutterEl.children;
  const codeLines = backdropContentEl.children;
  for (let i = 0; i < codeLines.length; i++) {
    const isTarget = i + 1 == activeLine;
    codeLines[i].classList.toggle("active", isTarget);
    if (gutterLines[i]) gutterLines[i].classList.toggle("active", isTarget);
  }
}

function scrollToLine(line: number) {
  const targetTop = Math.max(
    0,
    EDITOR_PADDING_TOP + (line - 1) * LINE_HEIGHT - editorEl.clientHeight / 2 + LINE_HEIGHT / 2,
  );
  editorEl.scrollTop = targetTop;
  syncScroll();
}

function renderSymbols() {
  const query = symSearchEl.value.trim();
  const list = query ? symbolIndex.search(query) : allSymbols;
  symCountEl.textContent = String(list.length);
  symbolsEl.innerHTML = "";

  for (let i = 0; i < list.length; i++) {
    const sym = list[i];
    const li = document.createElement("li");
    li.innerHTML = `<span class="sym-kind">${sym.kind ?? "sym"}</span><span class="sym-name"></span><span class="sym-loc">:${sym.line}</span>`;
    li.querySelector(".sym-name")!.textContent = sym.name;
    li.addEventListener("click", () => {
      symbolIndex.recordSelection(sym.name);
      activeLine = sym.line;
      updateActiveLineUI();
      scrollToLine(activeLine);
    });
    symbolsEl.appendChild(li);
  }
}

function renderAll() {
  const code = editorEl.value;
  const lines = code.split("\n");
  const linesWithNl = lines.map((lineText, i) =>
    i < lines.length - 1 ? lineText + "\n" : lineText,
  );
  const scopeTable = currentHighlighter.ir.scopes;

  const t0 = performance.now();
  const { lineResults } = currentHighlighter.highlightDocument(linesWithNl);
  const hlMs = performance.now() - t0;
  lastLinesWithNl = linesWithNl;
  lastLineResults = lineResults;

  const gutterFrag = document.createDocumentFragment();
  const codeFrag = document.createDocumentFragment();

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const lr = lineResults[i];
    const tokens = applyScopeEvents(linesWithNl[i].length, lr.startScopes, lr.startClearStack, lr.events);
    const isActive = i + 1 == activeLine;

    const noDiv = document.createElement("div");
    noDiv.className = isActive ? "gutter-line active" : "gutter-line";
    noDiv.textContent = String(i + 1);
    gutterFrag.appendChild(noDiv);

    const lineDiv = document.createElement("div");
    lineDiv.className = isActive ? "code-line active" : "code-line";

    for (let j = 0; j < tokens.length; j++) {
      const tok = tokens[j];
      const end = Math.min(tok.end, lineText.length);
      if (end <= tok.start) continue;
      const names = tok.scopes.map((id) => scopeTable[id]);
      const styled = styleForScopes(names);

      const span = document.createElement("span");
      span.className = "tok";
      span.textContent = lineText.slice(tok.start, end);
      if (styled.color) span.style.color = styled.color;
      if (styled.style == "italic") span.style.fontStyle = "italic";
      if (styled.style == "bold") span.style.fontWeight = "600";
      span.dataset.line = String(i);
      span.dataset.col = String(tok.start);
      lineDiv.appendChild(span);
    }

    codeFrag.appendChild(lineDiv);
  }

  const t1 = performance.now();
  allSymbols = symbolIndex.indexFile("playground", code, currentHighlighter, currentRules);
  const idxMs = performance.now() - t1;

  hoveredTok = null;
  lastInspectedKey = "";
  gutterEl.innerHTML = "";
  gutterEl.appendChild(gutterFrag);
  backdropContentEl.innerHTML = "";
  backdropContentEl.appendChild(codeFrag);
  syncScroll();
  renderSymbols();

  metricsEl.textContent = `${lines.length} lines · compile ${currentCompileMs.toFixed(1)}ms · highlight ${hlMs.toFixed(2)}ms · index ${idxMs.toFixed(2)}ms`;
}

function clearInspection() {
  lastInspectedKey = "";
  inspectEmptyEl.hidden = false;
  inspectContentEl.hidden = true;
}

function parseContextName(fullName: string | undefined): {
  syntaxPath: string;
  syntaxShort: string;
  ctxName: string;
  isAnon: boolean;
} {
  if (!fullName) {
    return { syntaxPath: "", syntaxShort: "", ctxName: "(anonymous)", isAnon: true };
  }
  const hashIdx = fullName.indexOf("#");
  if (hashIdx == -1) {
    return { syntaxPath: "", syntaxShort: "", ctxName: fullName, isAnon: fullName.includes(":anon") };
  }
  const syntaxPath = fullName.slice(0, hashIdx);
  const ctxName = fullName.slice(hashIdx + 1);
  const syntaxShort = shortFileName(syntaxPath).replace(/\.sublime-syntax$/, "");
  return {
    syntaxPath,
    syntaxShort,
    ctxName,
    isAnon: ctxName.includes(":anon"),
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function jumpToGrammarContext(syntaxPath: string, ctxName: string) {
  const baseName = ctxName.replace(/\[.*$/, "");
  // Find the file in currentFiles (or fall back to searching all loaded files for inherited contexts).
  const candidatePaths = syntaxPath && syntaxPath in currentFiles
    ? [syntaxPath, ...Object.keys(currentFiles).filter((p) => p != syntaxPath)]
    : Object.keys(currentFiles);

  const re = new RegExp(`^  ${escapeRegExp(baseName)}:\\s*(?:#.*)?$`, "m");
  for (const path of candidatePaths) {
    const src = currentFiles[path];
    if (!src) continue;
    const match = re.exec(src);
    if (match != null) {
      if (currentGrammarFile != path) {
        currentGrammarFile = path;
        grammarFileEl.value = path;
        grammarEl.value = src;
      }
      const lineIdx = src.slice(0, match.index).split("\n").length - 1;
      grammarEl.focus();
      grammarEl.setSelectionRange(match.index, match.index + match[0].length);
      grammarEl.scrollTop = Math.max(0, lineIdx * 19 - grammarEl.clientHeight / 3);
      return;
    }
  }
}

function showInspection(loc: string, info: PositionInspection) {
  inspectEmptyEl.hidden = true;
  inspectContentEl.hidden = false;
  inspectLocEl.textContent = loc;

  const scopeTable = currentHighlighter.ir.scopes;
  const scopeNames = info.scopes.map((id) => scopeTable[id]);
  inspectScopesEl.innerHTML = "";
  inspectScopesEl.title = scopeNames.join(" ");
  for (let i = 0; i < scopeNames.length; i++) {
    const span = document.createElement("span");
    span.className = i == scopeNames.length - 1 ? "scope-item leaf" : "scope-item";
    span.textContent = scopeNames[i];
    inspectScopesEl.appendChild(span);
  }

  const contexts = currentHighlighter.ir.contexts;
  const ctxIds = info.contexts;
  inspectContextsEl.innerHTML = "";
  let prevSyntaxId = -1;
  for (let i = 0; i < ctxIds.length; i++) {
    if (i > 0) {
      const sep = document.createElement("span");
      sep.className = "ctx-sep";
      sep.textContent = "›";
      inspectContextsEl.appendChild(sep);
    }

    const ctx = contexts[ctxIds[i]];
    const parsed = parseContextName(ctx?.name);
    const isLast = i == ctxIds.length - 1;
    const showSyntax = parsed.syntaxShort != "" && (i == 0 || ctx.syntaxId != prevSyntaxId);
    prevSyntaxId = ctx?.syntaxId ?? -1;

    const el = document.createElement("button");
    el.type = "button";
    el.className = "ctx-item" + (isLast ? " active" : "") + (parsed.isAnon ? " anon" : "");
    el.title = `${ctx?.name ?? "(anonymous)"}${parsed.isAnon ? "" : " — click to jump to grammar"}`;
    if (showSyntax) {
      const synSpan = document.createElement("span");
      synSpan.className = "ctx-syntax";
      synSpan.textContent = parsed.syntaxShort;
      const hashSpan = document.createElement("span");
      hashSpan.className = "ctx-hash";
      hashSpan.textContent = "#";
      el.appendChild(synSpan);
      el.appendChild(hashSpan);
    }
    el.appendChild(document.createTextNode(parsed.ctxName));
    el.addEventListener("click", () => jumpToGrammarContext(parsed.syntaxPath, parsed.ctxName));
    inspectContextsEl.appendChild(el);
  }
}

function inspectAt(lineIdx: number, col: number, force = false) {
  const line = lastLinesWithNl[lineIdx];
  if (line == null) return;
  const key = `${lineIdx}:${col}`;
  if (!force && key == lastInspectedKey) return;
  lastInspectedKey = key;

  const startState =
    lineIdx == 0 ? currentHighlighter.createState() : lastLineResults[lineIdx - 1].endState;
  const info = currentHighlighter.inspectPosition(line, col, startState);
  showInspection(`${lineIdx + 1}:${col}`, info);
}

function inspectCaretScope(force = false) {
  const pos = editorEl.selectionStart;
  const before = editorEl.value.slice(0, pos);
  const lineIdx = before.split("\n").length - 1;
  const lastNl = before.lastIndexOf("\n");
  const col = pos - (lastNl + 1);
  inspectAt(lineIdx, col, force);
}

function handleTabKey(el: HTMLTextAreaElement, e: KeyboardEvent) {
  if (e.key != "Tab") return;
  e.preventDefault();
  const indent = el == editorEl && presetEl.value == "go" ? "\t" : "  ";
  if (!document.execCommand("insertText", false, indent)) {
    const start = el.selectionStart;
    const end = el.selectionEnd;
    el.setRangeText(indent, start, end, "end");
    el.dispatchEvent(new Event("input"));
  }
}

editorEl.addEventListener("scroll", syncScroll);
editorEl.addEventListener("input", () => {
  renderAll();
  inspectCaretScope(true);
});
editorEl.addEventListener("keyup", () => inspectCaretScope());
editorEl.addEventListener("click", () => inspectCaretScope());
editorEl.addEventListener("keydown", (e) => handleTabKey(editorEl, e));

editorEl.addEventListener("mousemove", (e) => {
  const elements = document.elementsFromPoint(e.clientX, e.clientY);
  let target: HTMLElement | null = null;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el instanceof HTMLElement && el.classList.contains("tok")) {
      target = el;
      break;
    }
  }
  if (hoveredTok != target) {
    hoveredTok?.classList.remove("hovered");
    hoveredTok = target;
    hoveredTok?.classList.add("hovered");
  }
  if (target != null) {
    const lineIdx = Number(target.dataset.line);
    const col = Number(target.dataset.col);
    inspectAt(lineIdx, col);
  }
});

editorEl.addEventListener("mouseleave", () => {
  hoveredTok?.classList.remove("hovered");
  hoveredTok = null;
  lastInspectedKey = "";
});

grammarFileEl.addEventListener("change", () => {
  currentGrammarFile = grammarFileEl.value;
  grammarEl.value = currentFiles[currentGrammarFile] ?? "";
  grammarEl.scrollTop = 0;
  grammarEl.scrollLeft = 0;
});

grammarEl.addEventListener("keydown", (e) => handleTabKey(grammarEl, e));
grammarEl.addEventListener("input", () => {
  currentFiles[currentGrammarFile] = grammarEl.value;
  window.clearTimeout(compileTimer);
  compileTimer = window.setTimeout(() => {
    if (compileCurrentGrammar()) {
      renderAll();
    }
  }, 150);
});

presetEl.addEventListener("change", () => loadPreset(presetEl.value));
resetEl.addEventListener("click", () => loadPreset(presetEl.value));
symSearchEl.addEventListener("input", renderSymbols);

loadPreset(presetEl.value);
