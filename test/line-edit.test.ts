import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { changedLines } from "../site/cm-highlight.ts";
import { createProjectIndex, editDocument, extractSymbols, highlightDocument } from "../src/index.ts";

describe("explicit line edits", () => {
  it("preserves prior snapshots and reuses the suffix on insert and delete", () => {
    const first = highlightDocument("ts", "let a = 1;\nlet b = 2;");
    const next = editDocument(first, { from: 1, to: 1, lines: ["// new"] });
    expect(next.lines).toEqual(["let a = 1;\n", "// new\n", "let b = 2;"]);
    expect(next.lineResults[2]).toBe(first.lineResults[1]);
    const last = editDocument(next, { from: 1, to: 2, lines: [] });
    expect(last.lines).toEqual(first.lines);
    expect(last.lineResults).toEqual(first.lineResults);
    expect([last.from, last.to]).toEqual([1, 1]);
  });

  it("updates line endings, duplicate symbols and state after multiline edits", () => {
    const project = createProjectIndex();
    const file = "a.ts";
    const lines = ["function f() {}"];
    project.add(file, lines[0]);
    for (const edit of [
      { from: 1, to: 1, lines: ["function f() {}", "function g() {}"] },
      { from: 0, to: 1, lines: ["/*"] },
      { from: 2, to: 2, lines: ["*/"] },
      { from: 0, to: 3, lines: [] },
      { from: 0, to: 1, lines: [] },
      { from: 0, to: 1, lines: ["function f() {}", ""] },
      { from: 1, to: 2, lines: [] },
    ]) {
      lines.splice(edit.from, edit.to - edit.from, ...edit.lines);
      if (!lines.length) lines.push("");
      const code = lines.join("\n");
      const expected = extractSymbols(file, code);
      expect(project.edit(file, edit)).toEqual(expected);
      expect(project.lookup("f")).toEqual(expected.filter((e) => e.name == "f"));
      expect(project.document(file)?.lineResults).toEqual(highlightDocument("ts", code).lineResults);
    }
  });

  it("retains the file limit and other files sharing a symbol", () => {
    const index = createProjectIndex();
    const line = "function f() {}";
    index.add("a.ts", [line, line, line].join("\n"), { maxLineLength: line.length });
    index.add("b.ts", line);
    index.edit("a.ts", { from: 1, to: 2, lines: [line + " "] });
    expect(index.lookup("f").map((e) => [e.file, e.line])).toEqual([["a.ts", 1], ["a.ts", 3], ["b.ts", 1]]);
    index.edit("a.ts", { from: 1, to: 2, lines: [line] });
    expect(index.lookup("f").map((e) => e.line)).toEqual([1, 2, 3, 1]);
  });

  it("rejects invalid edits without losing the cache", () => {
    const project = createProjectIndex();
    const edit = { from: 0, to: 2, lines: [] };
    expect(() => project.edit("a.ts", edit)).toThrow();
    project.add("a.ts", "function f() {}");
    const old = project.document("a.ts");
    expect(() => project.edit("a.ts", edit)).toThrow(RangeError);
    expect(() => project.edit("a.ts", { from: 0, to: 1, lines: ["a\nb"] })).toThrow(TypeError);
    expect(project.document("a.ts")).toBe(old);
  });

  it("converts combined CodeMirror changes to one range, including boundary lines", () => {
    let state = EditorState.create({ doc: "a\nb\nc\nd" });
    let result = highlightDocument("ts", state.doc.toString());
    for (const changes of [
      [{ from: 0, insert: "1\n" }, { from: 4, to: 6, insert: "2" }],
      [{ from: 1, to: 2 }],
      [{ from: 0, to: 3, insert: "/*\n" }],
      [{ from: 0, to: 0, insert: "\n" }],
    ]) {
      const tr = state.update({ changes });
      result = editDocument(result, changedLines(tr));
      state = tr.state;
      expect(result.lines.join("")).toBe(state.doc.toString());
      expect(result.lineResults).toEqual(highlightDocument("ts", state.doc.toString()).lineResults);
    }
  });
});
