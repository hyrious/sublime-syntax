import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { compileTheme, engine, getHighlighter, mariana } from "../src/index.ts";
import { setHighlighter, setTheme, setTokenHighlight, SublimeHighlightPlugin } from "../site/cm-highlight.ts";

function editor(indexed = false, inspect = true) {
  const view = {
    state: EditorState.create({ doc: "function old() {}\n" }),
    get visibleRanges() { return [{ from: 0, to: this.state.doc.length }]; },
  };
  const onHighlighted = vi.fn();
  const onInspect = vi.fn();
  const plugin = new SublimeHighlightPlugin(view, {
    highlighter: getHighlighter("ts")!,
    theme: compileTheme(mariana),
    symbolRules: indexed ? engine.symbolRules : undefined,
    onHighlighted,
    onInspect: inspect ? onInspect : undefined,
  });

  function dispatch(spec: TransactionSpec) {
    const tr = view.state.update(spec);
    view.state = tr.state;
    plugin.update({
      transactions: [tr],
      startState: tr.startState,
      state: tr.state,
      changes: tr.changes,
      docChanged: tr.docChanged,
      viewportChanged: false,
      selectionSet: tr.selection != null,
    });
  }

  return { view, plugin, dispatch, onHighlighted, onInspect };
}

describe("CodeMirror highlighting", () => {
  it("redraws the theme and cursor without reindexing", () => {
    const { view, plugin, dispatch, onHighlighted, onInspect } = editor(true);
    expect(plugin.decorations.size).toBeGreaterThan(0);
    dispatch({ effects: setTheme.of(compileTheme({})) });
    expect(plugin.decorations.size).toBe(0);
    dispatch({ effects: setTokenHighlight.of(true) });
    expect(plugin.inspectDecorations.size).toBe(1);
    dispatch({ selection: { anchor: view.state.doc.line(1).to } });
    expect(onInspect).toHaveBeenLastCalledWith(expect.objectContaining({ boundary: "$", token: null }));
    dispatch({ selection: { anchor: view.state.doc.length } });
    expect(onInspect).toHaveBeenLastCalledWith(expect.objectContaining({ boundary: "^$", token: null }));
    expect(onHighlighted).toHaveBeenCalledTimes(1);
  });

  it("removes the token outline even without an inspection callback", () => {
    const { plugin, dispatch } = editor(false, false);
    dispatch({ effects: setTokenHighlight.of(true) });
    expect(plugin.inspectDecorations.size).toBe(1);
    dispatch({ effects: setTokenHighlight.of(false) });
    expect(plugin.inspectDecorations.size).toBe(0);
  });

  it.each([false, true])("edits and replaces the language with indexing enabled = %s", (indexed) => {
    const { view, plugin, dispatch, onHighlighted, onInspect } = editor(indexed);
    dispatch({ changes: { from: 9, to: 12, insert: "renamed" } });
    const result = onHighlighted.mock.lastCall![0];
    expect(result.lineResults).toEqual(engine.highlightDocument("ts", "function renamed() {}\n").lineResults);
    expect(result.symbols.map((s: { name: string }) => s.name)).toEqual(indexed ? ["renamed"] : []);

    dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "# Heading" }, effects: setHighlighter.of(getHighlighter("md")!) });
    expect(onInspect.mock.lastCall![0].scopes).toContain("markup.heading.1.markdown");
    dispatch({ effects: setHighlighter.of(null) });
    expect(plugin.decorations.size).toBe(0);
    expect(onInspect).toHaveBeenLastCalledWith(null);
    expect(onHighlighted.mock.lastCall![0].symbols).toEqual([]);
  });
});

it("paints the Markdown fence body once per line, including blank heredoc lines", () => {
  const { view, plugin, dispatch } = editor();
  const insert = ["```ruby", "query = <<~SQL", "", "  SELECT name FROM #{table}", "SQL", "```", "`inline`"].join("\n");
  dispatch({
    changes: { from: 0, to: view.state.doc.length, insert },
    effects: setHighlighter.of(getHighlighter("md")!),
  });
  const blocks: number[] = [];
  const inline: number[] = [];
  plugin.decorations.between(0, insert.length, (from, to, decoration) => {
    const { spec } = decoration;
    if (spec.class === "cm-line-bg") {
      expect(from).toBe(to);
      expect(spec.attributes.style).toBe("--line-bg:#59667361");
      blocks.push(view.state.doc.lineAt(from).number);
    } else if (spec.attributes.style.includes("background:")) {
      inline.push(view.state.doc.lineAt(from).number);
    }
  });
  expect(blocks).toEqual([2, 3, 4, 5]);
  expect(new Set(inline)).toEqual(new Set([7]));
});

it("extends a comment background only where it covers the newline", () => {
  const { view, plugin, dispatch } = editor();
  const insert = "let x; /* start\ninside\nend */\n";
  dispatch({
    changes: { from: 0, to: view.state.doc.length, insert },
    effects: setTheme.of(compileTheme({ comment: { background: "#abc" } })),
  });
  const lines: [number, string][] = [];
  const marks: string[] = [];
  plugin.decorations.between(0, insert.length, (from, to, { spec }) => {
    if (from === to) {
      expect(spec.attributes.style).toBe("--line-bg:#abc");
      lines.push([view.state.doc.lineAt(from).number, spec.class]);
    } else {
      marks.push(insert.slice(from, to));
    }
  });
  expect(lines).toEqual([[1, "cm-eol-bg"], [2, "cm-line-bg"]]);
  expect(marks).toEqual(["/*", " start", "end ", "*/"]);
});
