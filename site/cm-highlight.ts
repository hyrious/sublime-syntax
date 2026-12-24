import { StateEffect, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import {
  createSymbolIndex,
  editDocument,
  type CompiledTheme,
  type DocumentHighlightResult,
  type Highlighter,
  type LineEdit,
  type LineHighlightEntry,
  type SymbolEntry,
  type SymbolIndex,
  type SymbolRule,
} from "../src/core.ts";
import { inspectCursor, tokenDecoration, visibleDecorations, type EditorInspectInfo } from "./cm-decorations.ts";

export interface SublimeHighlightConfig {
  readonly highlighter: Highlighter | null;
  readonly theme: CompiledTheme;
  readonly highlightInspectedToken?: boolean;
  readonly symbolRules?: readonly SymbolRule[];
  readonly onHighlighted?: (info: {
    readonly symbols: SymbolEntry[];
    readonly lineResults: readonly LineHighlightEntry[];
    readonly ms: number;
  }) => void;
  readonly onInspect?: (info: EditorInspectInfo | null) => void;
}

export const setHighlighter = StateEffect.define<Highlighter | null>();
export const setTheme = StateEffect.define<CompiledTheme>();
export const setTokenHighlight = StateEffect.define<boolean>();

type DocumentChange = Pick<ViewUpdate, "startState" | "state" | "changes">;
type HighlightUpdate = DocumentChange & Pick<ViewUpdate, "transactions" | "docChanged" | "viewportChanged" | "selectionSet">;
type HighlightView = Pick<EditorView, "state" | "visibleRanges">;

// Enclose all changes in one range so the parser sees one coherent revision.
export function changedLines(update: DocumentChange): LineEdit {
  const before = update.startState.doc;
  const after = update.state.doc;
  let first = before.length;
  let last = 0;
  let newLast = 0;
  update.changes.iterChangedRanges((fromA, toA, _fromB, toB) => {
    first = Math.min(first, fromA);
    last = toA;
    newLast = toB;
  });
  const from = before.lineAt(first).number - 1;
  const to = before.lineAt(last).number;
  const end = after.lineAt(newLast).number;
  const lines: string[] = [];
  for (let i = from + 1; i <= end; i++) lines.push(after.line(i).text);
  return { from, to, lines };
}

const file = "editor";

export class SublimeHighlightPlugin {
  decorations = Decoration.none;
  inspectDecorations = Decoration.none;
  private highlighter: Highlighter | null;
  private theme: CompiledTheme;
  private showToken: boolean;
  private readonly index: SymbolIndex | undefined;
  private result: DocumentHighlightResult | undefined;
  private readonly view: HighlightView;
  private readonly config: SublimeHighlightConfig;

  constructor(view: HighlightView, config: SublimeHighlightConfig) {
    this.view = view;
    this.config = config;
    this.highlighter = config.highlighter;
    this.theme = config.theme;
    this.showToken = Boolean(config.highlightInspectedToken);
    this.index = config.symbolRules ? createSymbolIndex() : undefined;
    this.highlight();
    this.paint();
    this.inspect();
  }

  update(update: HighlightUpdate): void {
    const { highlighter, theme, showToken } = this;
    for (const tr of update.transactions) {
      for (const effect of tr.effects) {
        if (effect.is(setHighlighter)) this.highlighter = effect.value;
        if (effect.is(setTheme)) this.theme = effect.value;
        if (effect.is(setTokenHighlight)) this.showToken = effect.value;
      }
    }

    const languageChanged = highlighter !== this.highlighter;
    if (languageChanged) this.highlight();
    else if (update.docChanged && this.highlighter) this.highlight(changedLines(update));

    const refresh = languageChanged || update.docChanged || theme !== this.theme;
    if (refresh || update.viewportChanged) this.paint();
    if (refresh || update.selectionSet || showToken !== this.showToken) this.inspect();
  }

  private highlight(edit?: LineEdit): void {
    const { highlighter, index, config, result } = this;
    if (!highlighter) {
      index?.removeFile(file);
      this.result = undefined;
      if (result) config.onHighlighted?.({ lineResults: [], symbols: [], ms: 0 });
      return;
    }

    const start = performance.now();
    const { doc } = this.view.state;
    let symbols: SymbolEntry[] = [];
    if (index && config.symbolRules) {
      symbols = edit
        ? index.editFile(file, edit)
        : index.indexFile(file, doc.toString(), highlighter, config.symbolRules, { maxLineLength: Infinity });
      this.result = index.document(file)!;
    } else if (edit && result) {
      this.result = editDocument(result, edit);
    } else {
      const lines = doc.toJSON();
      for (let i = 0; i < lines.length - 1; i++) lines[i] += "\n";
      this.result = highlighter.highlightDocument(lines);
    }
    config.onHighlighted?.({ lineResults: this.result.lineResults, symbols, ms: performance.now() - start });
  }

  private paint(): void {
    this.decorations = this.result ? visibleDecorations(this.view, this.result, this.theme) : Decoration.none;
  }

  private inspect(): void {
    const { state } = this.view;
    const info = this.result && (this.config.onInspect || this.showToken)
      ? inspectCursor(state, this.result, this.theme) : null;
    this.inspectDecorations = this.showToken ? tokenDecoration(state, info) : Decoration.none;
    this.config.onInspect?.(info);
  }
}

export function sublimeHighlight(config: SublimeHighlightConfig): Extension {
  return ViewPlugin.define((view) => new SublimeHighlightPlugin(view, config), {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) =>
      EditorView.decorations.of((view) => view.plugin(plugin)?.inspectDecorations ?? Decoration.none),
  });
}
