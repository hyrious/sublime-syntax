import {
  compileSyntax,
  createHighlighter,
  createSymbolIndex,
  parseSelector,
  parseTmPreferences,
  type Highlighter,
  type ScopeSelector,
  type SymbolEntry,
  type SymbolRule,
} from "./src/index.ts";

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
const editorEl = document.getElementById("editor") as HTMLTextAreaElement;
const previewEl = document.getElementById("preview") as HTMLDivElement;
const symbolsEl = document.getElementById("symbols") as HTMLUListElement;
const symCountEl = document.getElementById("sym-count") as HTMLSpanElement;
const symSearchEl = document.getElementById("sym-search") as HTMLInputElement;
const metricsEl = document.getElementById("metrics") as HTMLSpanElement;
const scopeBarEl = document.getElementById("scope-bar") as HTMLElement;

const highlighterCache = new Map<string, { highlighter: Highlighter; compileMs: number }>();
let currentHighlighter: Highlighter;
let currentCompileMs = 0;
let currentRules: readonly SymbolRule[] = [];
const symbolIndex = createSymbolIndex();
let allSymbols: SymbolEntry[] = [];
let activeLine = -1;

function loadPreset(key: string) {
  const preset = PRESETS[key];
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
  currentRules = preset.rules;
  editorEl.value = preset.sample;
  symSearchEl.value = "";
  activeLine = -1;
  renderAll();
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
      const lineNodes = previewEl.querySelectorAll<HTMLDivElement>(".code-line");
      lineNodes.forEach((node, idx) => {
        const isTarget = idx + 1 == activeLine;
        node.classList.toggle("active", isTarget);
        if (isTarget) node.scrollIntoView({ block: "center", behavior: "smooth" });
      });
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
  const allTokens = currentHighlighter.tokenizeDocument(linesWithNl);
  const hlMs = performance.now() - t0;

  const frag = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const tokens = allTokens[i];

    const lineDiv = document.createElement("div");
    lineDiv.className = "code-line" + (i + 1 == activeLine ? " active" : "");

    const noSpan = document.createElement("span");
    noSpan.className = "line-no";
    noSpan.textContent = String(i + 1);
    lineDiv.appendChild(noSpan);

    const codeSpan = document.createElement("span");
    codeSpan.className = "line-code";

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
      span.dataset.scopes = names.join(" ");
      span.dataset.loc = `${i + 1}:${tok.start}`;
      codeSpan.appendChild(span);
    }

    lineDiv.appendChild(codeSpan);
    frag.appendChild(lineDiv);
  }

  const t1 = performance.now();
  allSymbols = symbolIndex.indexFile("playground", code, currentHighlighter, currentRules);
  const idxMs = performance.now() - t1;

  previewEl.innerHTML = "";
  previewEl.appendChild(frag);
  renderSymbols();

  metricsEl.textContent = `${lines.length} lines · compile ${currentCompileMs.toFixed(1)}ms · highlight ${hlMs.toFixed(2)}ms · index ${idxMs.toFixed(2)}ms`;
}

previewEl.addEventListener("mouseover", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>(".tok");
  if (target == null) return;
  scopeBarEl.innerHTML = `<strong>${target.dataset.loc}</strong>${target.dataset.scopes}`;
});

presetEl.addEventListener("change", () => loadPreset(presetEl.value));
editorEl.addEventListener("input", renderAll);
symSearchEl.addEventListener("input", renderSymbols);

loadPreset(presetEl.value);
