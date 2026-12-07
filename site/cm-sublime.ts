import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { EditorState, RangeSetBuilder, StateEffect, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  applyScopeEvents,
  compileTheme,
  mariana,
  type CompiledTheme,
  type Highlighter,
  type LineHighlightEntry,
  type PositionInspection,
  type ThemeInput,
  type ThemeStyle,
} from "../src/core.ts";

export interface EditorInspectInfo {
  readonly line: number; // 0-based
  readonly col: number; // 0-based
  readonly scopes: readonly string[];
  readonly contexts: readonly string[];
  readonly source: "cursor" | "hover";
}

export interface SublimeHighlightConfig {
  readonly highlighter: Highlighter | null;
  readonly theme: CompiledTheme;
  readonly onHighlighted?: (info: {
    readonly lineResults: readonly LineHighlightEntry[];
    readonly ms: number;
  }) => void;
  readonly onInspect?: (info: EditorInspectInfo | null) => void;
}

export const setSublimeConfigEffect = StateEffect.define<{
  readonly highlighter?: Highlighter | null;
  readonly theme?: CompiledTheme;
}>();

function styleToCss(style: ThemeStyle): string {
  const parts: string[] = [];
  if (style.color) parts.push(`color:${style.color}`);
  if (style.background) parts.push(`background:${style.background}`);
  if (style.fontStyle) {
    if (style.fontStyle.includes("italic")) parts.push("font-style:italic");
    if (style.fontStyle.includes("bold")) parts.push("font-weight:600");
    if (style.fontStyle.includes("underline")) parts.push("text-decoration:underline");
  }
  return parts.join(";");
}

function createSublimeHighlightPlugin(initial: SublimeHighlightConfig): Extension {
  const markCache = new Map<string, Decoration>();
  const getMark = (css: string): Decoration => {
    let mark = markCache.get(css);
    if (!mark) {
      mark = Decoration.mark({ attributes: { style: css } });
      markCache.set(css, mark);
    }
    return mark;
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none;
      highlighter: Highlighter | null = initial.highlighter;
      theme: CompiledTheme = initial.theme;
      lines: string[] = [];
      lineResults: LineHighlightEntry[] = [];
      private hoverActive = false;

      constructor(readonly view: EditorView) {
        this.rehighlight(view);
      }

      update(update: ViewUpdate): void {
        let configChanged = false;
        for (const tr of update.transactions) {
          for (const ef of tr.effects) {
            if (ef.is(setSublimeConfigEffect)) {
              if (ef.value.highlighter !== undefined) {
                this.highlighter = ef.value.highlighter;
              }
              if (ef.value.theme !== undefined) {
                this.theme = ef.value.theme;
              }
              configChanged = true;
            }
          }
        }

        if (update.docChanged || configChanged) {
          this.rehighlight(update.view);
        } else if (update.viewportChanged) {
          this.decorations = this.buildVisibleDecorations(update.view);
        }

        if (
          initial.onInspect &&
          !this.hoverActive &&
          (update.selectionSet || update.docChanged || configChanged)
        ) {
          this.emitInspectAtPos(update.view, update.view.state.selection.main.head, "cursor");
        }
      }

      rehighlight(view: EditorView): void {
        if (!this.highlighter) {
          this.lines = [];
          this.lineResults = [];
          this.decorations = Decoration.none;
          return;
        }
        const doc = view.state.doc;
        const lines: string[] = new Array(doc.lines);
        for (let i = 1; i <= doc.lines; i++) {
          lines[i - 1] = doc.line(i).text + "\n";
        }
        const t0 = performance.now();
        const res = this.highlighter.highlightDocument(lines);
        const ms = performance.now() - t0;
        this.lines = lines;
        this.lineResults = res.lineResults;
        this.decorations = this.buildVisibleDecorations(view);
        initial.onHighlighted?.({ lineResults: this.lineResults, ms });
      }

      buildVisibleDecorations(view: EditorView): DecorationSet {
        const hl = this.highlighter;
        if (!hl || this.lineResults.length === 0) return Decoration.none;

        const builder = new RangeSetBuilder<Decoration>();
        const doc = view.state.doc;
        const scopeNames = hl.ir.scopes;
        const styleCache = new Map<string, string>();
        const paintedLines = new Set<number>();

        for (const { from, to } of view.visibleRanges) {
          const startLine = doc.lineAt(from).number;
          const endLine = doc.lineAt(to).number;

          for (let lineNo = startLine; lineNo <= endLine; lineNo++) {
            if (paintedLines.has(lineNo)) continue;
            paintedLines.add(lineNo);

            const entry = this.lineResults[lineNo - 1];
            if (!entry) continue;
            const lineObj = doc.line(lineNo);
            const len = lineObj.length;
            if (len === 0) continue;

            const spans = applyScopeEvents(
              len,
              entry.startScopes,
              entry.startClearStack,
              entry.events,
            );
            for (const span of spans) {
              const start = Math.min(span.start, len);
              const end = Math.min(span.end, len);
              if (end <= start) continue;
              const key = span.scopes.join(",");
              let css = styleCache.get(key);
              if (css === undefined) {
                const names = span.scopes.map((id) => scopeNames[id] ?? "");
                const resolved = this.theme.resolve(names);
                css = resolved ? styleToCss(resolved) : "";
                styleCache.set(key, css);
              }
              if (css) {
                builder.add(
                  lineObj.from + start,
                  lineObj.from + end,
                  getMark(css),
                );
              }
            }
          }
        }

        return builder.finish();
      }

      emitInspectAtPos(view: EditorView, pos: number, source: "cursor" | "hover"): void {
        if (!initial.onInspect || !this.highlighter) return;
        const lineObj = view.state.doc.lineAt(pos);
        const lineIdx = lineObj.number - 1;
        const col = pos - lineObj.from;
        const prevState =
          (lineIdx > 0 ? this.lineResults[lineIdx - 1]?.endState : undefined) ??
          this.highlighter.createState();
        const inspection: PositionInspection = this.highlighter.inspectPosition(
          lineObj.text + "\n",
          col,
          prevState,
        );
        const scopeNames = this.highlighter.ir.scopes;
        const contextNames = this.highlighter.ir.contexts;
        initial.onInspect({
          line: lineIdx,
          col,
          scopes: inspection.scopes.map((id) => scopeNames[id] ?? `#${id}`),
          contexts: inspection.contexts.map(
            (id) => contextNames[id]?.name ?? `ctx#${id}`,
          ),
          source,
        });
      }

      handleMouseMove = (event: MouseEvent, view: EditorView): void => {
        if (!initial.onInspect || !this.highlighter) return;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos == null) return;
        this.hoverActive = true;
        this.emitInspectAtPos(view, pos, "hover");
      };

      handleMouseLeave = (_event: MouseEvent, view: EditorView): void => {
        if (!this.hoverActive) return;
        this.hoverActive = false;
        this.emitInspectAtPos(view, view.state.selection.main.head, "cursor");
      };
    },
    {
      decorations: (plugin) => plugin.decorations,
      eventHandlers: {
        mousemove(event, view) {
          this.handleMouseMove(event, view);
        },
        mouseleave(event, view) {
          this.handleMouseLeave(event, view);
        },
      },
    },
  );
}

const baseEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      fontSize: "13px",
      backgroundColor: "transparent",
      color: "var(--editor-fg, #d8dee9)",
    },
    ".cm-scroller": {
      fontFamily: "var(--mono)",
      lineHeight: "1.6",
      overflow: "auto",
      colorScheme: "dark",
    },
    ".cm-content": {
      padding: "10px 0",
      caretColor: "var(--accent, #5fb3b3)",
    },
    ".cm-line": {
      padding: "0 14px",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--muted, #7f8899)",
      borderRight: "1px solid var(--border, #2c313c)",
      fontSize: "11.5px",
      userSelect: "none",
    },
    ".cm-lineNumbers .cm-gutterElement": {
      padding: "0 10px 0 12px",
      minWidth: "36px",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(95, 179, 179, 0.08)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(95, 179, 179, 0.12)",
      color: "var(--text, #d8dee9)",
    },
    "&.cm-focused .cm-cursor": {
      borderLeftColor: "var(--accent, #5fb3b3)",
    },
    "&.cm-focused .cm-selectionBackground, ::selection": {
      backgroundColor: "rgba(95, 179, 179, 0.25)",
    },
    "&.cm-focused": {
      outline: "none",
    },
  },
  { dark: true },
);

export interface CreateSublimeEditorOptions {
  readonly parent: HTMLElement;
  readonly doc: string;
  readonly highlighter: Highlighter | null;
  readonly theme?: ThemeInput;
  readonly readOnly?: boolean;
  readonly onChange?: (doc: string) => void;
  readonly onHighlighted?: SublimeHighlightConfig["onHighlighted"];
  readonly onInspect?: SublimeHighlightConfig["onInspect"];
}

export interface SublimeEditorHandle {
  readonly view: EditorView;
  getDoc(): string;
  setDoc(next: string): void;
  setHighlighter(highlighter: Highlighter | null): void;
  setDocAndHighlighter(next: string, highlighter: Highlighter | null): void;
  setTheme(theme: ThemeInput): void;
  jumpToLine(lineZeroBased: number): void;
  destroy(): void;
}

export function createSublimeEditor(options: CreateSublimeEditorOptions): SublimeEditorHandle {
  const compiledTheme = compileTheme(options.theme ?? mariana);
  let suppressChange = false;

  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
    baseEditorTheme,
    createSublimeHighlightPlugin({
      highlighter: options.highlighter,
      theme: compiledTheme,
      onHighlighted: options.onHighlighted,
      onInspect: options.onInspect,
    }),
  ];

  if (options.readOnly) {
    extensions.push(EditorState.readOnly.of(true));
  }

  if (options.onChange) {
    const onChange = options.onChange;
    extensions.push(
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !suppressChange) {
          onChange(update.state.doc.toString());
        }
      }),
    );
  }

  const view = new EditorView({
    state: EditorState.create({ doc: options.doc, extensions }),
    parent: options.parent,
  });

  return {
    view,
    getDoc() {
      return view.state.doc.toString();
    },
    setDoc(next: string) {
      if (view.state.doc.toString() === next) return;
      suppressChange = true;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
      });
      suppressChange = false;
    },
    setHighlighter(highlighter: Highlighter | null) {
      view.dispatch({
        effects: setSublimeConfigEffect.of({ highlighter }),
      });
    },
    setDocAndHighlighter(next: string, highlighter: Highlighter | null) {
      const changed = view.state.doc.toString() !== next;
      suppressChange = true;
      view.dispatch({
        changes: changed ? { from: 0, to: view.state.doc.length, insert: next } : undefined,
        effects: setSublimeConfigEffect.of({ highlighter }),
      });
      suppressChange = false;
    },
    setTheme(theme: ThemeInput) {
      view.dispatch({
        effects: setSublimeConfigEffect.of({ theme: compileTheme(theme) }),
      });
    },
    jumpToLine(lineZeroBased: number) {
      const clamped = Math.max(1, Math.min(view.state.doc.lines, lineZeroBased + 1));
      const line = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "center" }),
      });
      view.focus();
    },
    destroy() {
      view.destroy();
    },
  };
}
