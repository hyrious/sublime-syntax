import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { Annotation, EditorState, type Extension } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { compileTheme, mariana, type Highlighter, type ThemeInput } from "../src/core.ts";
import {
  setHighlighter,
  setTheme,
  setTokenHighlight,
  sublimeHighlight,
  type SublimeHighlightConfig,
} from "./cm-highlight.ts";

export type { EditorInspectInfo } from "./cm-decorations.ts";

const replaceDocument = Annotation.define<boolean>();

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
      caretColor: "var(--editor-caret, var(--accent, #5fb3b3))",
    },
    ".cm-line": {
      padding: "0 14px",
    },
    ".cm-line-bg": {
      // background-origin only applies to images, so use a solid gradient to
      // start after the left padding and keep background-color for the active line.
      // Double the width to paint through the right padding without measuring it.
      backgroundImage: "linear-gradient(var(--line-bg), var(--line-bg))",
      backgroundOrigin: "content-box",
      backgroundRepeat: "no-repeat",
      backgroundSize: "200% 100%",
    },
    ".cm-eol-bg": {
      position: "relative",
      overflow: "clip",
    },
    ".cm-eol-bg::after": {
      // Leave left at its static position immediately after the last character.
      content: '""',
      position: "absolute",
      top: 0,
      bottom: 0,
      width: "100%",
      backgroundColor: "var(--line-bg)",
      pointerEvents: "none",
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
      borderLeftColor: "var(--editor-caret, var(--accent, #5fb3b3))",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection": {
      backgroundColor: "var(--editor-selection, rgba(95, 179, 179, 0.25))",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-inspect-token": {
      outline: "1px solid rgba(95, 179, 179, 0.7)",
      outlineOffset: "-1px",
      borderRadius: "2px",
    },
  },
  { dark: true },
);

export interface CreateSublimeEditorOptions extends Omit<SublimeHighlightConfig, "theme"> {
  readonly parent: HTMLElement;
  readonly doc: string;
  readonly theme?: ThemeInput;
  readonly readOnly?: boolean;
  readonly extensions?: Extension;
  readonly onChange?: (doc: string) => void;
}

export interface SublimeEditorHandle {
  readonly view: EditorView;
  getDoc(): string;
  setDoc(next: string): void;
  setHighlighter(highlighter: Highlighter | null): void;
  setDocAndHighlighter(next: string, highlighter: Highlighter | null): void;
  setTheme(theme: ThemeInput): void;
  setHighlightInspectedToken(enabled: boolean): void;
  jumpToPosition(lineZeroBased: number, column?: number, options?: { readonly focus?: boolean }): void;
  destroy(): void;
}

export function createSublimeEditor(options: CreateSublimeEditorOptions): SublimeEditorHandle {
  const { parent, doc, theme, readOnly, extensions: extra, onChange, ...config } = options;
  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    history(),
    keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
    baseEditorTheme,
    sublimeHighlight({ ...config, theme: compileTheme(theme ?? mariana) }),
  ];

  if (extra) extensions.push(extra);
  if (readOnly) extensions.push(EditorState.readOnly.of(true));
  if (onChange) {
    extensions.push(EditorView.updateListener.of((update) => {
      if (update.transactions.some((tr) => tr.docChanged && !tr.annotation(replaceDocument))) {
        onChange(update.state.doc.toString());
      }
    }));
  }

  const view = new EditorView({ doc, extensions, parent });

  function setDoc(next: string, highlighter?: Highlighter | null): void {
    const changed = view.state.doc.toString() !== next;
    if (!changed && highlighter === undefined) return;
    view.dispatch({
      changes: changed ? { from: 0, to: view.state.doc.length, insert: next } : undefined,
      effects: highlighter === undefined ? undefined : setHighlighter.of(highlighter),
      annotations: replaceDocument.of(true),
    });
  }

  return {
    view,
    getDoc: () => view.state.doc.toString(),
    setDoc,
    setDocAndHighlighter: setDoc,
    setHighlighter(highlighter) {
      view.dispatch({ effects: setHighlighter.of(highlighter) });
    },
    setTheme(theme) {
      view.dispatch({ effects: setTheme.of(compileTheme(theme)) });
    },
    setHighlightInspectedToken(enabled) {
      view.dispatch({ effects: setTokenHighlight.of(enabled) });
    },
    jumpToPosition(lineZeroBased: number, column = 0, options?: { readonly focus?: boolean }) {
      const clampedLine = Math.max(1, Math.min(view.state.doc.lines, lineZeroBased + 1));
      const line = view.state.doc.line(clampedLine);
      const clampedCol = Math.max(0, Math.min(line.length, column));
      const pos = line.from + clampedCol;
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "center" }),
      });
      if (options?.focus !== false) view.focus();
    },
    destroy() {
      view.destroy();
    },
  };
}
