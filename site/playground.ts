import goSyntaxRaw from "../test/fixtures/packages/Go/Go.sublime-syntax?raw";
import jsonSyntaxRaw from "../test/fixtures/packages/JSON/JSON.sublime-syntax?raw";
import jsPlainSyntaxRaw from "../test/fixtures/packages/JavaScript/JavaScript (Plain).sublime-syntax?raw";
import jsRegexSyntaxRaw from "../test/fixtures/packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax?raw";
import jsSymbolListRaw from "../test/fixtures/packages/JavaScript/Symbol List.tmPreferences?raw";
import tsPlainSyntaxRaw from "../test/fixtures/packages/JavaScript/TypeScript (Plain).sublime-syntax?raw";
import tsSyntaxRaw from "../test/fixtures/packages/JavaScript/TypeScript.sublime-syntax?raw";
import regexSyntaxRaw from "../.cache/sublimehq-packages/Regular Expressions/RegExp.sublime-syntax?raw";
import rubySqlEmbedRaw from "../.cache/sublimehq-packages/Ruby/Embeddings/SQL (for Ruby).sublime-syntax?raw";
import rubySymbolListRaw from "../.cache/sublimehq-packages/Ruby/Symbol List - Methods.tmPreferences?raw";
import rubySyntaxRaw from "../.cache/sublimehq-packages/Ruby/Ruby.sublime-syntax?raw";
import mysqlSyntaxRaw from "../.cache/sublimehq-packages/SQL/MySQL.sublime-syntax?raw";
import sqlBasicSyntaxRaw from "../.cache/sublimehq-packages/SQL/SQL (basic).sublime-syntax?raw";
import sqlSyntaxRaw from "../.cache/sublimehq-packages/SQL/SQL.sublime-syntax?raw";

import { getHighlighter as getEditorHighlighter } from "../.cache/site/editor-engine.js";
import { compileSyntax } from "../src/compiler/index.ts";
import { createHighlighter, type Highlighter } from "../src/core.ts";
import { createSublimeEditor, type EditorInspectInfo, type SublimeEditorHandle } from "./cm-sublime.ts";
import { getSiteTheme, SITE_THEMES } from "./themes.ts";

const MARKDOWN_SYNTAX = `%YAML 1.2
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

const GO_PREFS = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>name</key>
  <string>Symbol List: Functions &amp; Types</string>
  <key>scope</key>
  <string>source.go entity.name.function, source.go entity.name.type</string>
  <key>settings</key>
  <dict>
    <key>showInSymbolList</key>
    <integer>1</integer>
  </dict>
</dict>
</plist>
`;

const JSON_PREFS = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>name</key>
  <string>Symbol List: JSON Keys</string>
  <key>scope</key>
  <string>source.json meta.mapping.key string.quoted - punctuation</string>
  <key>settings</key>
  <dict>
    <key>showInSymbolList</key>
    <integer>1</integer>
  </dict>
</dict>
</plist>
`;

const MARKDOWN_PREFS = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>name</key>
  <string>Symbol List: Headings &amp; Embedded Symbols</string>
  <key>scope</key>
  <string>entity.name.section.markdown, source.go entity.name.function, source.ts entity.name.function</string>
  <key>settings</key>
  <dict>
    <key>showInSymbolList</key>
    <integer>1</integer>
  </dict>
</dict>
</plist>
`;

const TS_FILES: Record<string, string> = {
  "Packages/JavaScript/JavaScript (Plain).sublime-syntax": jsPlainSyntaxRaw,
  "Packages/JavaScript/TypeScript (Plain).sublime-syntax": tsPlainSyntaxRaw,
  "Packages/JavaScript/TypeScript.sublime-syntax": tsSyntaxRaw,
  "Packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax": jsRegexSyntaxRaw,
};

const RUBY_FILES: Record<string, string> = {
  "Packages/Ruby/Ruby.sublime-syntax": rubySyntaxRaw,
  "Packages/Ruby/Embeddings/SQL (for Ruby).sublime-syntax": rubySqlEmbedRaw,
  "Packages/SQL/SQL.sublime-syntax": sqlSyntaxRaw,
  "Packages/SQL/MySQL.sublime-syntax": mysqlSyntaxRaw,
  "Packages/SQL/SQL (basic).sublime-syntax": sqlBasicSyntaxRaw,
  "Packages/Regular Expressions/RegExp.sublime-syntax": regexSyntaxRaw,
};

interface PlaygroundPreset {
  readonly id: string;
  readonly label: string;
  readonly entry: string;
  readonly files: Record<string, string>;
  readonly tmPreferences: string;
  readonly sample: string;
}

const PRESETS: readonly PlaygroundPreset[] = [
  {
    id: "ts",
    label: "TypeScript",
    entry: "Packages/JavaScript/TypeScript.sublime-syntax",
    files: TS_FILES,
    tmPreferences: jsSymbolListRaw,
    sample: `// Rendered with official SublimeHQ/Packages TypeScript.sublime-syntax
export interface CacheOptions<T> {
  ttlMs: number;
  serialize?: (value: T) => string;
}

export type CacheKey = \`cache:\${string}\`;

export class TimedCache<T> {
  private readonly store = new Map<CacheKey, { value: T; expiresAt: number }>();

  constructor(private readonly options: CacheOptions<T>) {}

  get(key: CacheKey): T | undefined {
    const entry = this.store.get(key);
    if (!entry || Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: CacheKey, value: T): void {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.options.ttlMs,
    });
  }
}

export async function loadJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(\`HTTP \${res.status}\`);
  return (await res.json()) as T;
}
`,
  },
  {
    id: "go",
    label: "Go",
    entry: "Packages/Go/Go.sublime-syntax",
    files: { "Packages/Go/Go.sublime-syntax": goSyntaxRaw },
    tmPreferences: GO_PREFS,
    sample: `package worker

import (
\t"context"
\t"fmt"
\t"time"
)

type ServerConfig struct {
\tAddr    string
\tTimeout time.Duration
}

type Handler interface {
\tServe(ctx context.Context, payload []byte) error
}

func StartServer(ctx context.Context, cfg ServerConfig) error {
\tfmt.Printf("listening on %s (timeout=%v)\\n", cfg.Addr, cfg.Timeout)
\t<-ctx.Done()
\treturn ctx.Err()
}
`,
  },
  {
    id: "ruby",
    label: "Ruby (Heredoc)",
    entry: "Packages/Ruby/Ruby.sublime-syntax",
    files: RUBY_FILES,
    tmPreferences: rubySymbolListRaw,
    sample: `# Official SublimeHQ/Packages Ruby.sublime-syntax with dynamic \\1 / \\3 backreferences
class ReportBuilder
  def build(name, count)
    # Trailing arguments (, 1, :sym) stay Ruby code; heredoc body starts on next line
    foo(<<-EOF, 1, :sym)
      Hello, #{name}!
      Items: #{count}
    EOF

    # Embedded SQL heredoc with trailing arguments
    exec_sql(<<~'SQL', count, :readonly)
      SELECT id, title
      FROM reports
      WHERE owner = $1
      LIMIT $2;
    SQL
  end

  def literal_demo
    %q|custom delimiter via \\1|
  end
end
`,
  },
  {
    id: "markdown",
    label: "Markdown (custom Go and TS fences)",
    entry: "Packages/Markdown/Markdown.sublime-syntax",
    files: {
      "Packages/Markdown/Markdown.sublime-syntax": MARKDOWN_SYNTAX,
      "Packages/Go/Go.sublime-syntax": goSyntaxRaw,
      ...TS_FILES,
    },
    tmPreferences: MARKDOWN_PREFS,
    sample: `# Embedded Languages in Markdown

Fenced blocks embed **Go** and **TypeScript** using \`embed: scope:source.go\` and \`embed: scope:source.ts\`.

## Go Snippet

\`\`\`go
package main

import "fmt"

func Greet(name string) string {
\treturn fmt.Sprintf("Hello, %s!", name)
}
\`\`\`

## TypeScript Snippet

\`\`\`ts
export interface Metric {
  readonly name: string;
  readonly value: number;
}

export function formatMetric(m: Metric): string {
  return \`\${m.name}=\${m.value.toFixed(2)}\`;
}
\`\`\`
`,
  },
  {
    id: "json",
    label: "JSON",
    entry: "Packages/JSON/JSON.sublime-syntax",
    files: { "Packages/JSON/JSON.sublime-syntax": jsonSyntaxRaw },
    tmPreferences: JSON_PREFS,
    sample: `{
  "name": "@hyrious/sublime-syntax",
  "version": "0.1.0",
  "features": {
    "zeroWasm": true,
    "symbolIndex": true,
    "aotCompiler": true
  },
  "languages": ["typescript", "go", "python", "html", "css", "json"]
}
`,
  },
];

export interface PlaygroundHandle {
  setTheme(themeId: string): void;
  destroy(): void;
}

export function mountPlayground(
  container: HTMLElement,
  initialThemeId: string,
  onThemeChange?: (themeId: string) => void,
): PlaygroundHandle {
  let activePreset = PRESETS[0]!;
  let activeThemeId = initialThemeId;
  let activeLeftTab: "syntax" | "prefs" = "syntax";
  let inspectEnabled = false;
  let compileTimer: number | undefined;

  container.innerHTML = `
    <div class="pg-shell">
      <div class="pg-toolbar">
        <div class="pg-toolbar-group">
          <label class="inline-select">
            <span>Preset</span>
            <select id="pg-preset"></select>
          </label>
          <label class="inline-select">
            <span>Theme</span>
            <select id="pg-theme"></select>
          </label>
          <button type="button" class="btn-ghost" id="pg-reset">Reset</button>
        </div>
        <div class="pg-toolbar-group">
          <button type="button" class="btn-ghost" id="pg-inspect-toggle" aria-pressed="false">Scope Inspector</button>
        </div>
      </div>

      <div class="pg-workspace">
        <section class="pg-pane">
          <div class="pg-pane-header">
            <div class="pg-tabs" id="pg-left-tabs">
              <button type="button" data-tab="syntax" class="active">.sublime-syntax</button>
              <button type="button" data-tab="prefs">.tmPreferences (reference)</button>
            </div>
          </div>
          <div class="pg-editor-host" id="pg-syntax-host"></div>
          <div class="pg-editor-host" id="pg-prefs-host" hidden></div>
          <div class="pg-error-bar" id="pg-error" hidden></div>
        </section>

        <section class="pg-pane">
          <div class="pg-pane-header">
            <span>Syntax Preview</span>
          </div>
          <div class="pg-editor-host" id="pg-code-host"></div>
        </section>
      </div>

      <footer class="pg-inspector" id="pg-inspector" hidden>
        <div class="pg-inspect-loc" id="pg-inspect-loc">Move cursor</div>
        <div class="pg-inspect-items" id="pg-inspect-scopes"></div>
      </footer>
    </div>
  `;

  const presetSelect = container.querySelector<HTMLSelectElement>("#pg-preset")!;
  const themeSelect = container.querySelector<HTMLSelectElement>("#pg-theme")!;
  const resetBtn = container.querySelector<HTMLButtonElement>("#pg-reset")!;
  const inspectToggleBtn = container.querySelector<HTMLButtonElement>("#pg-inspect-toggle")!;
  const leftTabsEl = container.querySelector<HTMLElement>("#pg-left-tabs")!;
  const syntaxHost = container.querySelector<HTMLElement>("#pg-syntax-host")!;
  const prefsHost = container.querySelector<HTMLElement>("#pg-prefs-host")!;
  const codeHost = container.querySelector<HTMLElement>("#pg-code-host")!;
  const errorEl = container.querySelector<HTMLElement>("#pg-error")!;
  const inspectorEl = container.querySelector<HTMLElement>("#pg-inspector")!;
  const inspectLocEl = container.querySelector<HTMLElement>("#pg-inspect-loc")!;
  const inspectScopesEl = container.querySelector<HTMLElement>("#pg-inspect-scopes")!;

  for (const p of PRESETS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.label;
    presetSelect.appendChild(opt);
  }
  for (const t of SITE_THEMES) {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = t.label;
    themeSelect.appendChild(opt);
  }
  themeSelect.value = activeThemeId;

  const sublimeSyntaxHighlighter =
    getEditorHighlighter("sublime-text-syntax-definition-yaml") ?? null;
  const tmPrefsHighlighter = getEditorHighlighter("textmate-preferences-plist-xml") ?? null;
  const initialTheme = getSiteTheme(activeThemeId).scheme;

  const syntaxEditor: SublimeEditorHandle = createSublimeEditor({
    parent: syntaxHost,
    doc: activePreset.files[activePreset.entry] ?? "",
    highlighter: sublimeSyntaxHighlighter,
    theme: initialTheme,
    onChange: () => scheduleCompile(),
  });

  const prefsEditor: SublimeEditorHandle = createSublimeEditor({
    parent: prefsHost,
    doc: activePreset.tmPreferences,
    highlighter: tmPrefsHighlighter,
    theme: initialTheme,
  });

  const codeEditor: SublimeEditorHandle = createSublimeEditor({
    parent: codeHost,
    doc: activePreset.sample,
    highlighter: null,
    theme: initialTheme,
    onInspect: (info) => {
      if (inspectEnabled) renderInspect(info);
    },
  });

  function applyThemeStyles(themeId: string): void {
    activeThemeId = themeId;
    themeSelect.value = themeId;
    const entry = getSiteTheme(themeId);
    const bg = entry.scheme.background ?? "#303841";
    const fg = entry.scheme.foreground ?? "#d8dee9";
    for (const host of [syntaxHost, prefsHost, codeHost]) {
      host.style.backgroundColor = bg;
      host.style.setProperty("--editor-fg", fg);
      host.classList.toggle("is-light", Boolean(entry.isLight));
    }
    syntaxEditor.setTheme(entry.scheme);
    prefsEditor.setTheme(entry.scheme);
    codeEditor.setTheme(entry.scheme);
  }

  function renderInspect(info: EditorInspectInfo | null): void {
    if (!info) {
      inspectLocEl.textContent = "Move cursor";
      inspectScopesEl.innerHTML = "";
      return;
    }
    inspectLocEl.textContent = `L${info.line + 1}:${info.col + 1}`;
    inspectScopesEl.innerHTML = "";
    const scopes = info.scopes.length > 0 ? info.scopes : ["(root)"];
    for (const s of scopes) {
      const span = document.createElement("span");
      span.className = "pg-chip scope";
      span.textContent = s;
      inspectScopesEl.appendChild(span);
    }
  }

  function compileNow(nextSample?: string): void {
    try {
      const files: Record<string, string> = {
        ...activePreset.files,
        [activePreset.entry]: syntaxEditor.getDoc(),
      };
      const compiled = compileSyntax({
        entry: activePreset.entry,
        files,
        allowVersion1AsV2: true,
        ignoreMissingScopeRefs: true,
      });
      const hl: Highlighter = createHighlighter(compiled);
      errorEl.hidden = true;
      errorEl.textContent = "";
      if (nextSample !== undefined) {
        codeEditor.setDocAndHighlighter(nextSample, hl);
      } else {
        codeEditor.setHighlighter(hl);
      }
    } catch (err) {
      errorEl.hidden = false;
      errorEl.textContent = err instanceof Error ? err.message : String(err);
      if (nextSample !== undefined) {
        codeEditor.setDocAndHighlighter(nextSample, null);
      }
    }
  }

  function scheduleCompile(): void {
    if (compileTimer !== undefined) window.clearTimeout(compileTimer);
    compileTimer = window.setTimeout(compileNow, 180);
  }

  function loadPreset(id: string): void {
    activePreset = PRESETS.find((p) => p.id === id) ?? PRESETS[0]!;
    presetSelect.value = activePreset.id;
    syntaxEditor.setDoc(activePreset.files[activePreset.entry] ?? "");
    prefsEditor.setDoc(activePreset.tmPreferences);
    compileNow(activePreset.sample);
  }

  leftTabsEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
    if (!btn) return;
    activeLeftTab = btn.dataset.tab as "syntax" | "prefs";
    for (const b of leftTabsEl.querySelectorAll<HTMLButtonElement>("button[data-tab]")) {
      b.classList.toggle("active", b.dataset.tab === activeLeftTab);
    }
    syntaxHost.hidden = activeLeftTab !== "syntax";
    prefsHost.hidden = activeLeftTab !== "prefs";
    if (activeLeftTab === "syntax") syntaxEditor.view.requestMeasure();
    else prefsEditor.view.requestMeasure();
  });

  inspectToggleBtn.addEventListener("click", () => {
    inspectEnabled = !inspectEnabled;
    inspectToggleBtn.classList.toggle("active", inspectEnabled);
    inspectToggleBtn.setAttribute("aria-pressed", String(inspectEnabled));
    inspectorEl.hidden = !inspectEnabled;
    codeEditor.setHighlightInspectedToken(inspectEnabled);
  });

  presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
  themeSelect.addEventListener("change", () => {
    applyThemeStyles(themeSelect.value);
    onThemeChange?.(themeSelect.value);
  });
  resetBtn.addEventListener("click", () => loadPreset(activePreset.id));

  applyThemeStyles(activeThemeId);
  loadPreset(activePreset.id);

  return {
    setTheme(themeId: string) {
      applyThemeStyles(themeId);
    },
    destroy() {
      if (compileTimer !== undefined) window.clearTimeout(compileTimer);
      syntaxEditor.destroy();
      prefsEditor.destroy();
      codeEditor.destroy();
    },
  };
}
