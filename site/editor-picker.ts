import { icon } from "./icons.ts";
import { searchEditor, symbolKindLabel, type SearchFile, type SearchMode } from "./editor-commands.ts";
import type { SymbolEntry } from "../src/core.ts";

export function createPicker<T extends SearchFile>(
  dialog: HTMLDialogElement,
  files: readonly T[],
  navigate: (file: T, symbol: SymbolEntry | undefined, preview: boolean) => void,
) {
  dialog.innerHTML = `
    <div class="ed-modes">
      <button data-mode="files">Files</button>
      <button data-mode="local">File symbols</button>
      <button data-mode="global">All symbols</button>
      <span></span>
      <button aria-label="Close search">${icon("x")}</button>
    </div>
    <input autofocus type="text" autocomplete="off" spellcheck="false" role="combobox"
      aria-controls="ed-results" aria-expanded="true" aria-label="Search files and symbols">
    <div id="ed-results" role="listbox"></div>
    <footer>
      <span><kbd aria-label="Arrow Up or Down">${icon("arrow-up")}${icon("arrow-down")}</kbd> Move</span>
      <span><kbd aria-label="Enter">${icon("corner-down-left")}</kbd> Open</span>
      <span><kbd>Esc</kbd> Cancel</span>
    </footer>`;
  const input = dialog.querySelector("input")!;
  const list = dialog.querySelector<HTMLElement>("#ed-results")!;
  const modes = Array.from(dialog.querySelectorAll<HTMLButtonElement>("[data-mode]"));
  const count = dialog.querySelector("span")!;
  let active: T;
  let mode: SearchMode;
  let results: ReturnType<typeof searchEditor<T>> = [];
  let selected = 0;

  function select(index: number, preview = true) {
    list.children[selected]?.setAttribute("aria-selected", "false");
    selected = index;
    const row = list.children[index];
    if (row) {
      row.setAttribute("aria-selected", "true");
      row.scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", row.id);
    } else {
      input.removeAttribute("aria-activedescendant");
    }
    const target = results[index];
    if (preview && target) navigate(target.file, target.symbol, true);
    else navigate(active, undefined, true);
  }

  function commit(index: number) {
    const target = results[index];
    if (!target) return;
    dialog.close();
    navigate(target.file, target.symbol, false);
  }

  function cancel() {
    if (!dialog.open) return;
    dialog.close();
    navigate(active, undefined, false);
  }

  function render() {
    results = searchEditor(files, active, mode, input.value);
    count.textContent = String(results.length);
    list.replaceChildren();
    if (!results.length) list.textContent = input.value ? "No matches" : "No symbols found";
    results.forEach(({ name, file, symbol }, i) => {
      const row = document.createElement("div");
      row.id = `ed-result-${i}`;
      row.setAttribute("role", "option");
      const kind = document.createElement("small");
      kind.textContent = symbol ? symbolKindLabel(symbol.kind) : "file";
      const label = document.createElement("strong");
      label.textContent = name;
      const location = document.createElement("span");
      location.textContent = symbol ? `${file.name}:${symbol.line}` : file === active ? "Current" : "";
      row.append(kind, label, location);
      row.onclick = () => commit(i);
      list.append(row);
    });
    const filtering = Boolean(input.value.trim());
    const index = mode === "files" && !filtering ? files.indexOf(active) : 0;
    select(index, filtering);
  }

  function open(next: SearchMode, file: T) {
    if (!dialog.open) {
      active = file;
      input.value = "";
      dialog.showModal();
    }
    mode = next;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    input.placeholder = mode === "files" ? "Find a file" : mode === "local" ? `Find a symbol in ${active.name}` : "Find a symbol in all open files";
    render();
    input.focus();
  }

  for (const button of modes) button.onclick = () => open(button.dataset.mode as SearchMode, active);
  dialog.querySelector<HTMLButtonElement>("[aria-label='Close search']")!.onclick = cancel;
  dialog.oncancel = (event) => {
    event.preventDefault();
    cancel();
  };
  input.oninput = render;
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const left = event.key === "ArrowLeft";
      const edge = left ? 0 : input.value.length;
      if (input.selectionStart !== edge || input.selectionEnd !== edge) return;
      event.preventDefault();
      const index = modes.findIndex((button) => button.dataset.mode === mode);
      const next = (index + (left ? -1 : 1) + modes.length) % modes.length;
      open(modes[next].dataset.mode as SearchMode, active);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key === "Enter") {
      // Consume the key before the jump moves focus back to CodeMirror.
      event.preventDefault();
      event.stopPropagation();
      commit(selected);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const n = results.length;
      if (n) select((selected + (event.key === "ArrowDown" ? 1 : -1) + n) % n);
    }
  };
  return { open, cancel };
}
