import { history, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { formatFilename, formatTransaction } from "../site/editor-format.ts";

it("selects the parser from the active JavaScript variant", () => {
  expect(["javascript", "jsx", "typescript", "tsx", "json", "go", ""].map(formatFilename))
    .toEqual(["input.js", "input.jsx", "input.ts", "input.tsx", undefined, undefined, undefined]);
});

it("maps cursors and selections across format edits and undoes them together", () => {
  const doc = "const a=1;\nconst result=a+1;";
  const output = "const a = 1\nconst result = a + 1\n";
  const start = doc.indexOf("result");
  const state = EditorState.create({
    doc,
    extensions: [history(), EditorState.allowMultipleSelections.of(true)],
    selection: EditorSelection.create([
      EditorSelection.range(start, start + 6),
      EditorSelection.cursor(doc.lastIndexOf("1") + 1),
    ]),
  });
  const formatted = formatTransaction(state, output)!.state;
  expect(formatted.doc.toString()).toBe(output);
  expect(formatted.sliceDoc(formatted.selection.main.from, formatted.selection.main.to)).toBe("result");
  expect(formatted.selection.ranges[1].head).toBe(output.lastIndexOf("1") + 1);
  expect(formatTransaction(formatted, output)).toBeUndefined();
  expect(undo({ state: formatted, dispatch(transaction) {
    expect(transaction.state.doc.toString()).toBe(doc);
    expect(transaction.state.selection.eq(state.selection)).toBe(true);
  } })).toBe(true);
});
