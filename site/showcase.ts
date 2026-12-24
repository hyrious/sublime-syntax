import { symbolKindLabel } from "./editor-commands.ts";
import { icon } from "./icons.ts";
import { fuzzyMatchScore } from "../src/core.ts";
import {
  codeToAnsi,
  codeToHtml,
  engine,
  getHighlighter,
  languages as builtInLanguages,
  type SymbolEntry,
} from "../src/index.ts";
import { createSublimeEditor, type SublimeEditorHandle } from "./cm-sublime.ts";
import { renderInspect } from "./scope-inspector.ts";
import { SHOWCASE_SAMPLES, type ShowcaseSample } from "./samples.ts";
import { getSiteTheme, SITE_THEMES } from "./themes.ts";

export interface ShowcaseCallbacks {
  readonly onThemeChange?: (themeId: string) => void;
}

type OutputMode = "html" | "ansi" | "usage";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderAnsiToHtml(ansi: string): string {
  const regex = /\x1b\[([0-9;]*)m/g;
  let out = "";
  let lastIndex = 0;
  let color = "";
  let bg = "";
  let bold = false;
  let italic = false;
  let underline = false;

  const openSpan = (chunk: string) => {
    if (!chunk) return;
    const styles: string[] = [];
    if (color) styles.push(`color:${color}`);
    if (bg) styles.push(`background:${bg}`);
    if (bold) styles.push("font-weight:600");
    if (italic) styles.push("font-style:italic");
    if (underline) styles.push("text-decoration:underline");
    const escaped = escapeHtml(chunk);
    out += styles.length > 0 ? `<span style="${styles.join(";")}">${escaped}</span>` : escaped;
  };

  let m: RegExpExecArray | null;
  while ((m = regex.exec(ansi)) !== null) {
    openSpan(ansi.slice(lastIndex, m.index));
    lastIndex = regex.lastIndex;

    const codes = (m[1] ?? "0").split(";").map((n) => Number.parseInt(n, 10));
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]!;
      if (c === 0) {
        color = "";
        bg = "";
        bold = false;
        italic = false;
        underline = false;
      } else if (c === 1) {
        bold = true;
      } else if (c === 3) {
        italic = true;
      } else if (c === 4) {
        underline = true;
      } else if (c === 38 && codes[i + 1] === 2 && i + 4 < codes.length) {
        color = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
        i += 4;
      } else if (c === 48 && codes[i + 1] === 2 && i + 4 < codes.length) {
        bg = `rgb(${codes[i + 2]},${codes[i + 3]},${codes[i + 4]})`;
        i += 4;
      }
    }
  }
  openSpan(ansi.slice(lastIndex));
  return out;
}

function buildUsageSnippet(sample: ShowcaseSample, themeId: string): string {
  const themeComment =
    themeId === "mariana"
      ? `// Built-in Mariana theme is used by default`
      : `// Pass any ColorScheme, ThemeMap, or extendTheme(mariana, ...)`;
  return `import { codeToHtml, codeToAnsi, extractSymbolsFromCode } from "@hyrious/sublime-syntax";

${themeComment}
const html = codeToHtml(source, { lang: "${sample.lang}" });
const ansi = codeToAnsi(source, { lang: "${sample.lang}" });
const symbols = extractSymbolsFromCode(source, { lang: "${sample.lang}" });`;
}

export function mountShowcase(
  container: HTMLElement,
  callbacks: ShowcaseCallbacks,
): { setTheme: (themeId: string) => void } {
  let activeSampleId = SHOWCASE_SAMPLES[0]!.id;
  let activeThemeId = SITE_THEMES[0]!.id;
  let activeMode: OutputMode = "html";
  let showRawAnsi = false;
  let lastHighlightMs = 0;

  let cachedSymbols: SymbolEntry[] = [];

  let gotoOpen = false;
  let gotoQuery = "";
  let gotoSelectedIndex = 0;
  let gotoFiltered: SymbolEntry[] = [];
  let savedEditorState: { anchor: number; head: number; scrollTop: number } | null = null;

  const editedCodes = new Map<string, string>();

  container.innerHTML = `
    <div class="showcase">
      <header class="hero">
        <div>
          <h1>Syntax highlighting in JavaScript</h1>
          <p class="hero-lead">${builtInLanguages.length} languages with grammars adapted from Sublime Text.</p>
        </div>
        <a class="btn btn-primary" href="#editor">Open Editor ${icon("arrow-right")}</a>
      </header>

      <section class="demo-frame">
        <div class="demo-toolbar">
          <div class="demo-langs" id="sc-langs"></div>
          <div class="demo-controls">
            <label class="inline-select">
              <span>Theme</span>
              <select id="sc-theme"></select>
            </label>
            <div class="segmented" id="sc-modes" role="tablist">
              <button type="button" data-mode="html" class="active">Code</button>
              <button type="button" data-mode="ansi">ANSI</button>
              <button type="button" data-mode="usage">API</button>
            </div>
          </div>
        </div>

        <div class="demo-meta">
          <span class="demo-filename" id="sc-filename"></span>
          <span class="demo-stats" id="sc-stats"></span>
          <div class="demo-meta-actions">
            <button
              type="button"
              class="btn-ghost"
              id="sc-symbols-btn"
              aria-expanded="false"
              aria-controls="sc-goto-symbols"
              title="Go to Symbol (Command+Shift+O / Ctrl+Shift+O)"
            >Symbols</button>
            <button type="button" class="btn-ghost" id="sc-reset" hidden>Reset</button>
            <button type="button" class="btn-ghost" id="sc-raw-ansi" hidden>Show Raw Escapes</button>
            <button type="button" class="btn-ghost" id="sc-copy">Copy</button>
          </div>
        </div>

        <div class="demo-body" id="sc-body">
          <div class="sc-editor-wrap" id="sc-editor-wrap">
            <div class="sc-editor-host" id="sc-editor-host"></div>
            <div
              class="sc-goto-symbols"
              id="sc-goto-symbols"
              role="dialog"
              aria-label="Goto Symbol"
              hidden
            >
              <div class="sc-goto-header">
                <input
                  type="search"
                  id="sc-goto-input"
                  placeholder="Goto symbol..."
                  autocomplete="off"
                  spellcheck="false"
                />
                <span class="sc-goto-meta" id="sc-goto-meta"></span>
              </div>
              <ul class="sc-goto-list" id="sc-goto-list" role="listbox"></ul>
            </div>
            <aside class="sc-inspector" id="sc-inspector" aria-label="Token inspection"></aside>
          </div>
          <div class="sc-output-host" id="sc-output-host" hidden></div>
        </div>
      </section>
    </div>
  `;

  const langsEl = container.querySelector<HTMLElement>("#sc-langs")!;
  const themeSelect = container.querySelector<HTMLSelectElement>("#sc-theme")!;
  const modesEl = container.querySelector<HTMLElement>("#sc-modes")!;
  const filenameEl = container.querySelector<HTMLElement>("#sc-filename")!;
  const statsEl = container.querySelector<HTMLElement>("#sc-stats")!;
  const bodyEl = container.querySelector<HTMLElement>("#sc-body")!;
  const editorWrap = container.querySelector<HTMLElement>("#sc-editor-wrap")!;
  const inspector = container.querySelector<HTMLElement>("#sc-inspector")!;
  const editorHost = container.querySelector<HTMLElement>("#sc-editor-host")!;
  const outputHost = container.querySelector<HTMLElement>("#sc-output-host")!;
  const symbolsBtn = container.querySelector<HTMLButtonElement>("#sc-symbols-btn")!;
  const gotoPanel = container.querySelector<HTMLElement>("#sc-goto-symbols")!;
  const gotoInput = container.querySelector<HTMLInputElement>("#sc-goto-input")!;
  const gotoMeta = container.querySelector<HTMLElement>("#sc-goto-meta")!;
  const gotoList = container.querySelector<HTMLUListElement>("#sc-goto-list")!;
  const resetBtn = container.querySelector<HTMLButtonElement>("#sc-reset")!;
  const copyBtn = container.querySelector<HTMLButtonElement>("#sc-copy")!;
  const rawAnsiBtn = container.querySelector<HTMLButtonElement>("#sc-raw-ansi")!;

  function getActiveSample(): ShowcaseSample {
    return SHOWCASE_SAMPLES.find((s) => s.id === activeSampleId) ?? SHOWCASE_SAMPLES[0]!;
  }

  function getCurrentCode(): string {
    const sample = getActiveSample();
    return editedCodes.get(sample.id) ?? sample.code;
  }

  function updateEditorStats(): void {
    const sample = getActiveSample();
    const code = getCurrentCode();
    const lines = code.split("\n").length;
    statsEl.textContent = `${lines} ${lines === 1 ? "line" : "lines"}, updated in ${lastHighlightMs.toFixed(2)} ms`;
    resetBtn.hidden = activeMode !== "html" || code === sample.code;
  }

  const initialSample = getActiveSample();
  const initialTheme = getSiteTheme(activeThemeId);

  const editor: SublimeEditorHandle = createSublimeEditor({
    parent: editorHost,
    doc: initialSample.code,
    highlighter: getHighlighter(initialSample.lang) ?? null,
    theme: initialTheme.scheme,
    highlightInspectedToken: true,
    onInspect: (info) => renderInspect(inspector, info),
    onChange: (doc) => {
      const sample = getActiveSample();
      if (doc === sample.code) editedCodes.delete(sample.id);
      else editedCodes.set(sample.id, doc);
      if (activeMode === "html") updateEditorStats();
    },
    symbolRules: engine.symbolRules,
    onHighlighted: ({ ms, symbols }) => {
      cachedSymbols = symbols;
      symbolsBtn.textContent = `Symbols (${symbols.length})`;
      if (gotoOpen) renderGotoList(false);
      lastHighlightMs = ms;
      if (activeMode === "html") updateEditorStats();
    },
  });

  function previewSymbol(sym: SymbolEntry): void {
    editor.jumpToPosition(sym.line - 1, sym.column, { focus: false });
  }

  function commitSymbol(sym: SymbolEntry): void {
    savedEditorState = null;
    closeGotoPanel(false, false);
    editor.jumpToPosition(sym.line - 1, sym.column, { focus: true });
  }

  function restoreSavedEditorState(): void {
    if (!savedEditorState) return;
    const docLen = editor.view.state.doc.length;
    const anchor = Math.max(0, Math.min(docLen, savedEditorState.anchor));
    const head = Math.max(0, Math.min(docLen, savedEditorState.head));
    editor.view.dispatch({ selection: { anchor, head } });
    editor.view.scrollDOM.scrollTop = savedEditorState.scrollTop;
  }

  function updateGotoSelectionVisual(): void {
    const items = gotoList.querySelectorAll<HTMLLIElement>("li[data-index]");
    for (let i = 0; i < items.length; i++) {
      const li = items[i]!;
      const selected = i === gotoSelectedIndex;
      li.classList.toggle("is-selected", selected);
      li.setAttribute("aria-selected", String(selected));
      if (selected) {
        li.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function renderGotoList(previewActive: boolean): void {
    const trimmed = gotoQuery.trim();
    const upper = trimmed.toUpperCase();
    gotoFiltered = trimmed
      ? cachedSymbols
          .map((sym) => ({
            sym,
            score: fuzzyMatchScore(upper, sym.name, sym.name.toUpperCase()),
          }))
          .filter((x) => x.score > -Infinity)
          .sort((a, b) => b.score - a.score)
          .map((x) => x.sym)
      : cachedSymbols;

    gotoSelectedIndex = Math.min(gotoSelectedIndex, Math.max(0, gotoFiltered.length - 1));
    gotoMeta.textContent = `${gotoFiltered.length}/${cachedSymbols.length} symbols`;

    gotoList.replaceChildren();
    if (gotoFiltered.length === 0) {
      const empty = document.createElement("li");
      empty.className = "sc-goto-empty";
      empty.textContent =
        cachedSymbols.length === 0
          ? "No symbols extracted for this language."
          : "No matching symbols.";
      gotoList.appendChild(empty);
      return;
    }

    for (let i = 0; i < gotoFiltered.length; i++) {
      const sym = gotoFiltered[i]!;
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.dataset.index = String(i);
      const selected = i === gotoSelectedIndex;
      if (selected) li.className = "is-selected";
      li.setAttribute("aria-selected", String(selected));

      const kind = document.createElement("span");
      kind.className = "sym-kind";
      kind.textContent = symbolKindLabel(sym.kind);

      const name = document.createElement("span");
      name.className = "sym-name";
      name.textContent = sym.name;

      const loc = document.createElement("span");
      loc.className = "sym-loc";
      loc.textContent = `L${sym.line}`;

      li.append(kind, name, loc);
      gotoList.appendChild(li);
    }

    if (previewActive && gotoFiltered[gotoSelectedIndex]) {
      previewSymbol(gotoFiltered[gotoSelectedIndex]!);
    }
  }

  function openGotoPanel(): void {
    if (activeMode !== "html") {
      activeMode = "html";
      render();
    }
    if (!gotoOpen) {
      const sel = editor.view.state.selection.main;
      savedEditorState = {
        anchor: sel.anchor,
        head: sel.head,
        scrollTop: editor.view.scrollDOM.scrollTop,
      };
    }
    gotoOpen = true;
    gotoQuery = "";
    gotoSelectedIndex = 0;
    gotoInput.value = "";
    gotoPanel.hidden = false;
    symbolsBtn.classList.add("active");
    symbolsBtn.setAttribute("aria-expanded", "true");
    renderGotoList(false);
    gotoInput.focus();
  }

  function closeGotoPanel(restore = false, focusEditor = false): void {
    if (!gotoOpen) return;
    gotoOpen = false;
    gotoPanel.hidden = true;
    symbolsBtn.classList.remove("active");
    symbolsBtn.setAttribute("aria-expanded", "false");
    if (restore) restoreSavedEditorState();
    savedEditorState = null;
    if (focusEditor) editor.view.focus();
  }

  for (const sample of SHOWCASE_SAMPLES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lang-tab";
    btn.dataset.id = sample.id;
    btn.textContent = sample.label;
    btn.addEventListener("click", () => {
      closeGotoPanel(false, false);
      activeSampleId = sample.id;
      syncEditorToSample();
      render();
    });
    langsEl.appendChild(btn);
  }

  for (const theme of SITE_THEMES) {
    const opt = document.createElement("option");
    opt.value = theme.id;
    opt.textContent = theme.label;
    themeSelect.appendChild(opt);
  }

  function syncEditorToSample(): void {
    const sample = getActiveSample();
    editor.setDocAndHighlighter(getCurrentCode(), getHighlighter(sample.lang) ?? null);
  }

  function applyTheme(): void {
    const themeEntry = getSiteTheme(activeThemeId);
    const bg = themeEntry.scheme.background ?? "#303841";
    const fg = themeEntry.scheme.foreground ?? "#d8dee9";
    editorHost.style.backgroundColor = bg;
    editorHost.style.setProperty("--editor-fg", fg);
    editorHost.classList.toggle("is-light", Boolean(themeEntry.isLight));
    bodyEl.classList.toggle("is-light", Boolean(themeEntry.isLight));
    editor.setTheme(themeEntry.scheme);
  }

  themeSelect.addEventListener("change", () => {
    activeThemeId = themeSelect.value;
    callbacks.onThemeChange?.(activeThemeId);
    applyTheme();
    render();
  });

  modesEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-mode]");
    if (!btn) return;
    const nextMode = btn.dataset.mode as OutputMode;
    if (nextMode !== "html") closeGotoPanel(false, false);
    activeMode = nextMode;
    render();
  });

  symbolsBtn.addEventListener("click", () => {
    if (gotoOpen) closeGotoPanel(true, true);
    else openGotoPanel();
  });

  gotoInput.addEventListener("input", () => {
    gotoQuery = gotoInput.value;
    gotoSelectedIndex = 0;
    renderGotoList(gotoQuery.trim().length > 0);
  });

  gotoInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (gotoFiltered.length === 0) return;
      gotoSelectedIndex = (gotoSelectedIndex + 1) % gotoFiltered.length;
      updateGotoSelectionVisual();
      previewSymbol(gotoFiltered[gotoSelectedIndex]!);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (gotoFiltered.length === 0) return;
      gotoSelectedIndex = (gotoSelectedIndex - 1 + gotoFiltered.length) % gotoFiltered.length;
      updateGotoSelectionVisual();
      previewSymbol(gotoFiltered[gotoSelectedIndex]!);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = gotoFiltered[gotoSelectedIndex];
      if (target) commitSymbol(target);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeGotoPanel(true, true);
    }
  });

  gotoList.addEventListener("click", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLLIElement>("li[data-index]");
    if (!li) return;
    const idx = Number.parseInt(li.dataset.index ?? "", 10);
    const target = gotoFiltered[idx];
    if (target) commitSymbol(target);
  });

  document.addEventListener("pointerdown", (e) => {
    if (!gotoOpen) return;
    const target = e.target as Node;
    if (gotoPanel.contains(target) || symbolsBtn.contains(target)) return;
    closeGotoPanel(false, false);
  });

  container.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "o") {
      if (activeMode !== "html") return;
      e.preventDefault();
      if (gotoOpen) closeGotoPanel(true, true);
      else openGotoPanel();
    }
  });

  resetBtn.addEventListener("click", () => {
    const sample = getActiveSample();
    editedCodes.delete(sample.id);
    editor.setDoc(sample.code);
    if (gotoOpen) renderGotoList(false);
    render();
  });

  rawAnsiBtn.addEventListener("click", () => {
    showRawAnsi = !showRawAnsi;
    rawAnsiBtn.textContent = showRawAnsi ? "Show Terminal Preview" : "Show Raw Escapes";
    render();
  });

  copyBtn.addEventListener("click", async () => {
    const sample = getActiveSample();
    const themeEntry = getSiteTheme(activeThemeId);
    const code = getCurrentCode();
    try {
      if (activeMode === "html") {
        const html = codeToHtml(code, { lang: sample.lang, theme: themeEntry.scheme });
        if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": new Blob([html], { type: "text/html" }),
              "text/plain": new Blob([html], { type: "text/plain" }),
            }),
          ]);
        } else {
          await navigator.clipboard.writeText(html);
        }
      } else {
        const text =
          activeMode === "ansi"
            ? codeToAnsi(code, { lang: sample.lang, theme: themeEntry.scheme })
            : buildUsageSnippet(sample, themeEntry.id);
        await navigator.clipboard.writeText(text);
      }
      copyBtn.textContent = "Copied";
      setTimeout(() => {
        copyBtn.textContent = activeMode === "html" ? "Copy HTML" : "Copy";
      }, 1400);
    } catch {
      copyBtn.textContent = "Failed";
    }
  });

  function render(): void {
    const sample = getActiveSample();
    const themeEntry = getSiteTheme(activeThemeId);
    const code = getCurrentCode();

    for (const btn of langsEl.querySelectorAll<HTMLButtonElement>(".lang-tab")) {
      btn.classList.toggle("active", btn.dataset.id === sample.id);
    }
    for (const btn of modesEl.querySelectorAll<HTMLButtonElement>("button[data-mode]")) {
      btn.classList.toggle("active", btn.dataset.mode === activeMode);
    }
    themeSelect.value = themeEntry.id;
    symbolsBtn.hidden = activeMode !== "html";
    rawAnsiBtn.hidden = activeMode !== "ansi";
    copyBtn.textContent = activeMode === "html" ? "Copy HTML" : "Copy";
    filenameEl.textContent = `${sample.filename} (${sample.lang})`;

    if (activeMode === "html") {
      editorWrap.hidden = false;
      outputHost.hidden = true;
      editor.view.requestMeasure();
      updateEditorStats();
      return;
    }

    editorWrap.hidden = true;
    outputHost.hidden = false;
    resetBtn.hidden = true;

    if (activeMode === "ansi") {
      const t0 = performance.now();
      const ansi = codeToAnsi(code, {
        lang: sample.lang,
        theme: themeEntry.scheme,
      });
      const ms = performance.now() - t0;

      statsEl.textContent = `24-bit ANSI in ${ms.toFixed(2)} ms`;
      outputHost.className = "sc-output-host mode-ansi";

      if (showRawAnsi) {
        const printable = ansi.replace(/\x1b/g, "\\x1b");
        outputHost.innerHTML = `<pre class="ansi-raw"><code>${escapeHtml(printable)}</code></pre>`;
      } else {
        outputHost.innerHTML = `
          <div class="ansi-terminal">
            <div class="ansi-prompt">$ node examples/code-to-ansi.ts ${escapeHtml(sample.filename)}</div>
            <pre class="ansi-output"><code>${renderAnsiToHtml(ansi)}</code></pre>
          </div>
        `;
      }
    } else {
      const usage = buildUsageSnippet(sample, themeEntry.id);
      const html = codeToHtml(usage, {
        lang: "typescript",
        theme: themeEntry.scheme,
      });
      statsEl.textContent = "TypeScript";
      outputHost.className = `sc-output-host mode-html${themeEntry.isLight ? " is-light" : ""}`;
      outputHost.innerHTML = html;
    }
  }

  applyTheme();
  render();

  return {
    setTheme(themeId: string) {
      activeThemeId = themeId;
      applyTheme();
      render();
    },
  };
}
