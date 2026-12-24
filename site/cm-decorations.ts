import { RangeSetBuilder, type EditorState, type Line } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView } from "@codemirror/view";
import {
  applyScopeEvents,
  type CompiledTheme,
  type DocumentHighlightResult,
  type ThemeMatch,
  type ThemeStyle,
} from "../src/core.ts";

export interface InspectedToken {
  readonly start: number; // 0-based column on line
  readonly end: number; // 0-based exclusive column on line
  readonly text: string;
}

export interface EditorInspectInfo {
  readonly line: number; // 0-based
  readonly col: number; // 0-based
  readonly boundary: "^$" | "$" | null;
  readonly token: InspectedToken | null;
  readonly scopes: readonly string[];
  readonly themeMatch: ThemeMatch | null;
  readonly themeForeground: string | null;
  readonly themeBackground: string | null;
}

function styleToCss(style: ThemeStyle, fullLine: boolean): string {
  const parts: string[] = [];
  if (style.color) parts.push(`color:${style.color}`);
  if (style.background && !fullLine) parts.push(`background:${style.background}`);
  if (style.fontStyle) {
    if (style.fontStyle.includes("italic")) parts.push("font-style:italic");
    if (style.fontStyle.includes("bold")) parts.push("font-weight:600");
    if (style.fontStyle.includes("underline")) parts.push("text-decoration:underline");
  }
  return parts.join(";");
}

function lineTokens(result: DocumentHighlightResult, line: Line) {
  const entry = result.lineResults[line.number - 1];
  // Include the synthetic newline for empty lines and end-of-line inspection.
  return applyScopeEvents(line.length + 1, entry.startScopes, entry.startClearStack, entry.events);
}

export function visibleDecorations(
  view: Pick<EditorView, "state" | "visibleRanges">,
  result: DocumentHighlightResult,
  theme: CompiledTheme,
): DecorationSet {
  const { doc } = view.state;
  const builder = new RangeSetBuilder<Decoration>();
  const names = result.highlighter.ir.scopes;
  const styles = new Map<string, ThemeStyle | null>();
  const marks = new Map<string, Decoration | null>();

  function resolve(scopes: readonly number[]) {
    const key = scopes.join(",");
    let style = styles.get(key);
    if (style === undefined) {
      style = theme.resolve(scopes.map((id) => names[id]));
      styles.set(key, style);
    }
    return style;
  }

  let lastLine = 0;
  for (const { from, to } of view.visibleRanges) {
    // Visible ranges are ordered but can share a line across a fold.
    const first = Math.max(lastLine + 1, doc.lineAt(from).number);
    lastLine = doc.lineAt(to).number;
    for (let n = first; n <= lastLine; n++) {
      const line = doc.line(n);
      const spans = lineTokens(result, line);
      // The newline's background extends to the right edge. Only paint the
      // entire line when every token shares it, including on empty lines.
      const newline = spans.at(-1);
      const background = newline && resolve(newline.scopes)?.background;
      const fullLine = !!background && spans.every((span) => resolve(span.scopes)?.background === background);
      if (background) {
        builder.add(line.from, line.from, Decoration.line({
          class: fullLine ? "cm-line-bg" : "cm-eol-bg",
          attributes: { style: `--line-bg:${background}` },
        }));
      }
      for (const span of spans) {
        const end = Math.min(span.end, line.length);
        if (span.start >= end) continue;
        const key = (fullLine ? "line:" : "") + span.scopes.join(",");
        let mark = marks.get(key);
        if (mark === undefined) {
          const style = resolve(span.scopes);
          const css = style && styleToCss(style, fullLine);
          mark = css ? Decoration.mark({ attributes: { style: css } }) : null;
          marks.set(key, mark);
        }
        if (mark) builder.add(line.from + span.start, line.from + end, mark);
      }
    }
  }
  return builder.finish();
}

export function inspectCursor(
  state: EditorState,
  result: DocumentHighlightResult,
  theme: CompiledTheme,
): EditorInspectInfo | null {
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const col = pos - line.from;
  const span = lineTokens(result, line).find((s) => s.start <= col && col < s.end);
  if (!span) return null;

  const scopes = span.scopes.map((id) => result.highlighter.ir.scopes[id] ?? `#${id}`);
  const boundary = line.length === 0 ? "^$" : col === line.length ? "$" : null;
  const start = span.start;
  const end = Math.min(span.end, line.length);
  return {
    line: line.number - 1,
    col,
    boundary,
    token: boundary ? null : { start, end, text: line.text.slice(start, end) },
    scopes,
    themeMatch: theme.inspect(scopes),
    themeForeground: theme.foreground ?? null,
    themeBackground: theme.background ?? null,
  };
}

const inspectMark = Decoration.mark({ class: "cm-inspect-token" });

export function tokenDecoration(state: EditorState, info: EditorInspectInfo | null): DecorationSet {
  if (!info?.token) return Decoration.none;
  const { from } = state.doc.line(info.line + 1);
  return Decoration.set([inspectMark.range(from + info.token.start, from + info.token.end)]);
}
