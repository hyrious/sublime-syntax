import { EditorSelection, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, scrollPastEnd } from "@codemirror/view";
import { editorScrollbars } from "./editor-scrollbars.ts";
import { icon } from "./icons.ts";
import { engine, getHighlighter, resolveLanguage, type SymbolEntry } from "../src/index.ts";
import { createSublimeEditor, type EditorInspectInfo, type SublimeEditorHandle } from "./cm-sublime.ts";
import { editorCommand } from "./editor-commands.ts";
import { formatFilename, formatSource, formatTransaction } from "./editor-format.ts";
import { createPicker } from "./editor-picker.ts";
import { SHOWCASE_SAMPLES } from "./samples.ts";
import { renderInspect } from "./scope-inspector.ts";
import { getSiteTheme } from "./themes.ts";
import "./editor.css";

interface Tab {
  name: string;
  lang: string;
  host: HTMLElement;
  editor: SublimeEditorHandle;
  formatting?: Promise<string>;
  symbols: readonly SymbolEntry[];
  info: EditorInspectInfo | null;
}

const commonLanguages = [
  "typescript", "javascript", "tsx", "jsx", "html", "css",
  "python", "go", "ruby", "c", "cpp", "bash", "sql",
  "markdown", "json", "toml", "xml",
];

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const platform = mac ? "mac" : navigator.platform.startsWith("Win") ? "windows" : "linux";
const mod = mac ? "Command+" : "Ctrl+";
const formatKey = mac ? "Shift+Option+F" : "Shift+Alt+F";
const inspectKey = mac ? "Command+Option+P" : "Ctrl+Alt+Shift+P";

function shortcut(keys: string) {
  const labels = keys.split("+").map((key) => {
    if (key === "Command") return icon("command");
    if (key === "Option") return icon("option");
    if (key === "Shift" && mac) return icon("arrow-big-up");
    return key;
  });
  return `<kbd aria-label="${keys}">${labels.join(mac ? "" : "+")}</kbd>`;
}

export function mountEditor(container: HTMLElement) {
  container.innerHTML = `
    <section class="ed-workspace" data-platform="${platform}" aria-label="Editor">
      <header class="ed-head">
        <div class="ed-tabs"></div>
        <button class="ed-add" title="New file (${mod}N)" aria-label="New file">${icon("plus")}</button>
        <button class="ed-format" title="Format document (${formatKey} or ${mod}S)">Format ${shortcut(mac ? "Command+S" : formatKey)}</button>
        <button class="ed-files" title="Go to file (${mod}P)">Files ${shortcut(mod + "P")}</button>
      </header>
      <div class="ed-body">
        <div class="ed-stack">
          <div class="ed-empty"><button>${icon("plus")} New file ${shortcut(mod + "N")}</button></div>
        </div>
        <aside class="ed-panel sc-inspector" aria-label="Token inspection" hidden>
          <button aria-label="Close scope inspector">${icon("x")}</button>
          <div class="ed-scope-content"></div>
        </aside>
      </div>
      <footer class="ed-status">
        <button class="ed-local" title="Go to symbol (${mod}R or ${mod}Shift+O)">Symbols ${shortcut(mod + "R")}</button>
        <button class="ed-global" title="Go to symbol in all open files (${mod}Shift+R or ${mod}T)">All symbols ${shortcut(mod + "Shift+R")}</button>
        <button class="ed-inspect" aria-pressed="false" title="Inspect scope (${inspectKey})">Scope ${shortcut(inspectKey)}</button>
        <span class="ed-message" role="status"></span>
        <span class="ed-position"></span>
        <select aria-label="Language"></select>
      </footer>
      <dialog class="ed-picker" aria-label="Go to"></dialog>
      <dialog class="ed-name">
        <form>
          <label for="ed-filename"></label>
          <input id="ed-filename" autofocus required autocomplete="off" spellcheck="false">
          <footer><button type="button">Cancel</button><button type="submit"></button></footer>
        </form>
      </dialog>
    </section>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => container.querySelector<T>(selector)!;
  const tabs = find(".ed-tabs");
  const stack = find(".ed-stack");
  const empty = find(".ed-empty");
  const panel = find(".ed-panel");
  const inspector = find(".ed-scope-content");
  const inspectButton = find(".ed-inspect");
  const formatButton = find<HTMLButtonElement>(".ed-format");
  const message = find(".ed-message");
  const position = find(".ed-position");
  const language = find<HTMLSelectElement>("select");
  const picker = find<HTMLDialogElement>(".ed-picker");
  const naming = find<HTMLDialogElement>(".ed-name");
  const input = find<HTMLInputElement>("#ed-filename");
  const files: Tab[] = [];
  let active: Tab | undefined;
  let theme = getSiteTheme("mariana");

  language.add(new Option("Plain Text", ""));
  for (const id of commonLanguages) {
    language.add(new Option(resolveLanguage(id)!.name, id));
  }

  function updateLanguageMenu(file: Tab | undefined) {
    // Keep the detected grammar available even after a manual override.
    language.length = commonLanguages.length + 1;
    const detected = file && resolveLanguage(file.name);
    if (detected && !commonLanguages.includes(detected.id)) {
      language.add(new Option(detected.name, detected.id));
    }
    language.disabled = !file;
    language.value = file?.lang ?? "";
  }

  async function formatDocument() {
    const file = active;
    if (!file) return;
    const filename = formatFilename(file.lang);
    if (!filename || file.formatting) return;
    const { view } = file.editor;
    view.focus();
    const request = file.formatting = formatSource(filename, view.state.doc.toString());
    message.textContent = "Formatting…";
    try {
      const output = await request;
      if (file.formatting !== request) return;
      if (active === file) message.textContent = "";
      const transaction = formatTransaction(view.state, output);
      if (transaction) view.dispatch(transaction);
    } catch (error) {
      if (active === file && file.formatting === request) {
        message.textContent = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (file.formatting === request) file.formatting = undefined;
    }
  }

  function updateCursor() {
    if (!active) {
      position.textContent = "";
      return;
    }
    const { state } = active.editor.view;
    const pos = state.selection.main.head;
    const line = state.doc.lineAt(pos);
    position.textContent = `Ln ${line.number}, Col ${pos - line.from + 1}`;
    if (!panel.hidden) renderInspect(inspector, active.info);
  }

  function toggleScope() {
    panel.hidden = !panel.hidden;
    inspectButton.setAttribute("aria-pressed", String(!panel.hidden));
    active?.editor.setHighlightInspectedToken(!panel.hidden);
    active?.editor.view.focus();
  }

  function drawTabs() {
    tabs.replaceChildren();
    for (const file of files) {
      const tab = document.createElement("div");
      tab.className = "ed-tab";
      const label = document.createElement("button");
      label.textContent = file.name;
      label.title = `${file.name} — Double-click to rename (F2)`;
      label.setAttribute("aria-pressed", String(active === file));
      label.onclick = () => activate(file);
      label.ondblclick = () => nameFile(file);
      const close = document.createElement("button");
      close.innerHTML = icon("x");
      close.title = `Close ${file.name} (${mod}W)`;
      close.setAttribute("aria-label", `Close ${file.name}`);
      close.onclick = () => closeFile(file);
      tab.append(label, close);
      tabs.appendChild(tab);
    }
  }

  function activate(file: Tab | undefined, focus = true) {
    if (active && active !== file) active.host.hidden = true;
    active = file;
    empty.hidden = Boolean(file);
    updateLanguageMenu(file);
    formatButton.disabled = !file || !formatFilename(file.lang);
    message.textContent = file?.formatting ? "Formatting…" : "";
    for (const btn of container.querySelectorAll<HTMLButtonElement>(".ed-status button, .ed-files")) btn.disabled = !file;
    for (const [i, tab] of Array.from(tabs.children).entries()) {
      const selected = file === files[i];
      tab.firstElementChild!.setAttribute("aria-pressed", String(selected));
      if (selected) tab.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
    if (file) {
      file.host.hidden = false;
      file.editor.setHighlightInspectedToken(!panel.hidden);
      file.editor.view.requestMeasure();
      if (focus) file.editor.view.focus();
    } else {
      panel.hidden = true;
      inspectButton.setAttribute("aria-pressed", "false");
      find(".ed-empty button").focus();
    }
    updateCursor();
  }

  function addFile(name: string, doc = "") {
    const host = document.createElement("div");
    host.className = "ed-buffer sc-editor-host";
    host.hidden = true;
    stack.append(host);
    const lang = resolveLanguage(name)?.id ?? "";
    // The plugin reports the initial symbols during EditorView construction.
    const data = { name, lang, host, symbols: [] as readonly SymbolEntry[], info: null as EditorInspectInfo | null };
    const editor = createSublimeEditor({
      parent: host,
      doc,
      highlighter: lang ? getHighlighter(lang) ?? null : null,
      theme: theme.scheme,
      symbolRules: engine.symbolRules,
      extensions: [
        scrollPastEnd(), drawSelection(), editorScrollbars,
        EditorView.updateListener.of(({ docChanged }) => {
          if (!docChanged) return;
          file.formatting = undefined;
          if (active === file) message.textContent = "";
        }),
      ],
      onHighlighted({ symbols }) {
        data.symbols = symbols;
      },
      onInspect(info) {
        data.info = info;
        if (active?.host === host) updateCursor();
      },
    });
    const file: Tab = Object.assign(data, { editor });
    host.classList.toggle("is-light", Boolean(theme.isLight));
    editor.view.contentDOM.setAttribute("aria-label", name);
    files.push(file);
    drawTabs();
    return file;
  }

  function closeFile(file: Tab) {
    const index = files.indexOf(file);
    files.splice(index, 1);
    file.formatting = undefined;
    file.editor.destroy();
    file.host.remove();
    drawTabs();
    activate(active === file ? files[index] ?? files[index - 1] : active);
  }

  function changeLanguage(file: Tab, lang: string) {
    file.formatting = undefined;
    file.lang = lang;
    file.editor.setHighlighter(lang ? getHighlighter(lang) ?? null : null);
    activate(file);
  }

  function nameFile(file?: Tab) {
    let i = 1;
    while (files.some((f) => f.name === `untitled-${i}.ts`)) i++;
    input.value = file?.name ?? `untitled-${i}.ts`;
    input.setCustomValidity("");
    find(".ed-name label").textContent = file ? "Rename file" : "New file";
    find(".ed-name button[type=submit]").textContent = file ? "Rename" : "Create";
    naming.showModal();
    const dot = input.value.lastIndexOf(".");
    input.setSelectionRange(0, file && dot > 0 ? dot : input.value.length);
    find<HTMLFormElement>(".ed-name form").onsubmit = (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name || files.some((f) => f !== file && f.name === name)) {
        input.setCustomValidity(name ? "A file with this name is already open." : "Enter a file name.");
        input.reportValidity();
        return;
      }
      naming.close();
      if (file) {
        file.name = name;
        file.editor.view.contentDOM.setAttribute("aria-label", name);
        drawTabs();
        changeLanguage(file, resolveLanguage(name)?.id ?? "");
      } else {
        activate(addFile(name));
      }
    };
  }

  // A preview only changes selection and scroll. Keep the original snapshot
  // until the picker closes, even if it visits the same tab several times.
  const snapshots = new Map<Tab, () => void>();
  let previewed: SymbolEntry | undefined;
  const searchPanel = createPicker(picker, files, (file, symbol, preview) => {
    if (active && (active !== file || !symbol)) snapshots.get(active)?.();
    if (active !== file) activate(file, false);
    const { view } = file.editor;
    if (symbol && symbol !== previewed) {
      if (preview && !snapshots.has(file)) {
        const selection = view.state.selection;
        const scroll = view.scrollSnapshot();
        snapshots.set(file, () => view.dispatch({
          selection, effects: scroll, annotations: Transaction.addToHistory.of(false),
        }));
      }
      const line = view.state.doc.line(symbol.line);
      const range = EditorSelection.range(line.from + symbol.endColumn, line.from + symbol.column);
      view.dispatch({
        selection: EditorSelection.create([range]),
        effects: EditorView.scrollIntoView(range, { y: "center" }),
        annotations: Transaction.addToHistory.of(false),
      });
    }
    previewed = preview ? symbol : undefined;
    if (!preview) {
      snapshots.clear();
      view.focus();
    }
  });

  input.oninput = () => input.setCustomValidity("");
  find(".ed-name button[type=button]").onclick = () => naming.close();
  for (const dialog of [naming, picker]) {
    dialog.onclick = (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        if (dialog === picker) searchPanel.cancel();
        else dialog.close();
      }
    };
  }
  naming.oncancel = () => requestAnimationFrame(() => active?.editor.view.focus());
  language.onchange = () => active && changeLanguage(active, language.value);
  find(".ed-add").onclick = find(".ed-empty button").onclick = () => nameFile();
  formatButton.onclick = formatDocument;
  inspectButton.onclick = find(".ed-panel button").onclick = toggleScope;
  for (const mode of ["local", "global", "files"] as const) {
    find(`.ed-${mode}`).onclick = () => active && searchPanel.open(mode, active);
  }

  window.addEventListener("keydown", (event) => {
    if (container.hidden || event.isComposing || naming.open) return;
    const command = editorCommand(event, mac);
    const search = command === "local" || command === "global" || command === "files";
    if (picker.open && !search) return;
    if (!command) {
      if (event.key === "Escape" && !panel.hidden && active?.editor.view.hasFocus) toggleScope();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && command !== "next" && command !== "previous") return;
    if (command === "new") return nameFile();
    if (!active) return;
    if (search) return searchPanel.open(command, active);
    if (command === "format") return formatDocument();
    if (command === "inspect") return toggleScope();
    if (command === "rename") return nameFile(active);
    if (command === "close") return closeFile(active);
    const next = files.indexOf(active) + (command === "next" ? 1 : -1);
    activate(files[(next + files.length) % files.length]);
  }, true);

  for (const sample of SHOWCASE_SAMPLES) {
    if (["ts", "go", "ruby", "md"].includes(sample.id)) addFile(sample.filename, sample.code);
  }
  return {
    hide() {
      naming.close();
      searchPanel.cancel();
    },
    show(themeId: string) {
      theme = getSiteTheme(themeId);
      find(".ed-body").classList.toggle("is-light", Boolean(theme.isLight));
      stack.dataset.theme = theme.id;
      stack.style.background = theme.scheme.background ?? "#303841";
      stack.style.setProperty("--editor-fg", theme.scheme.foreground ?? "#d8dee9");
      for (const file of files) {
        file.host.classList.toggle("is-light", Boolean(theme.isLight));
        file.editor.setTheme(theme.scheme);
      }
      activate(active ?? files[0]);
    },
  };
}
