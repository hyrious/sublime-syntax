import { describe, expect, it } from "vitest";
import { compileSyntax, type RawContextItem } from "../src/compiler/index.ts";
import { createHighlighter } from "../src/core.ts";

function highlighter(contexts: Record<string, RawContextItem[]>) {
  return createHighlighter(compileSyntax({
    entry: "test.sublime-syntax",
    files: {
      "test.sublime-syntax": JSON.stringify({ scope: "source.test", version: 2, contexts }),
    },
  }));
}

describe("parser progress and search contracts", () => {
  it("skips empty matches over whole code points and still finds later text", () => {
    const hl = highlighter({
      main: [{ match: "(?=😀)|x", scope: "found" }],
    });
    const tokens = hl.tokenizeDocument(["😀x"])[0];
    expect(tokens.map((t) => [t.start, t.end, t.scopes.map((id) => hl.ir.scopes[id])])).toEqual([
      [0, 2, ["source.test"]],
      [2, 3, ["source.test", "found"]],
    ]);
  });

  it("breaks a zero-width action cycle without splitting a surrogate pair", () => {
    const hl = highlighter({
      main: [{ match: "(?=😀)", set: "main" }, { match: "x", scope: "found" }],
    });
    const tokens = hl.tokenizeDocument(["😀x"])[0];
    expect(tokens.map((t) => [t.start, t.end])).toEqual([[0, 2], [2, 3]]);
    expect(tokens[1].scopes.map((id) => hl.ir.scopes[id])).toContain("found");
  });

  it.each(["\\Gfoo", "(?:\\Gfoo|bar)"])("re-evaluates %s after the cursor advances", (match) => {
    const hl = highlighter({ main: [{ match, scope: "found" }, { match: "x" }] });
    const tokens = hl.tokenizeDocument(["xfoo"])[0];
    expect(tokens.map((t) => [t.start, t.end, t.scopes.map((id) => hl.ir.scopes[id])])).toEqual([
      [0, 1, ["source.test"]],
      [1, 4, ["source.test", "found"]],
    ]);
  });

  it("allows an empty action match after a scope-only search of the same regex", () => {
    const hl = highlighter({
      main: [{ match: "(?=a)", scope: "empty" }, { match: "(?=a)", push: "inner" }],
      inner: [{ match: "a", scope: "found", pop: true }],
    });
    const tokens = hl.tokenizeDocument(["a"])[0];
    expect(tokens[0].scopes.map((id) => hl.ir.scopes[id])).toEqual(["source.test", "found"]);
  });

  it.each(["a", "(?=a)"])("remembers exhausted sibling branches across lines (%s)", (match) => {
    const hl = highlighter({
      main: [
        { match, branch_point: "A", branch: ["one"] },
        { match, branch_point: "B", branch: ["two"] },
        { match: "a", scope: "fallback" },
      ],
      one: [{ meta_scope: "rejected.one" }, { match: "b", fail: "A" }],
      two: [{ meta_scope: "rejected.two" }, { match: "b", fail: "B" }],
    });
    const lines = ["a\n", "b\n", "a\n", "b\n"];
    const result = hl.tokenizeDocument(lines);
    for (const i of [0, 2]) {
      expect(result[i][0].scopes.map((id) => hl.ir.scopes[id])).toEqual(["source.test", "fallback"]);
      expect(result[i + 1][0].scopes.map((id) => hl.ir.scopes[id])).toEqual(["source.test"]);
    }
  });

  it("retries inner decisions when an outer branch changes its alternative", () => {
    const hl = highlighter({
      main: [{ match: "a", branch_point: "outer", branch: ["first", "second"] }],
      first: [{ include: "shared" }, { match: "b", fail: "outer" }],
      second: [{ include: "shared" }, { match: "b", scope: "found", pop: true }],
      shared: [{ match: "(?=b)", branch_point: "inner", branch: ["reject"] }],
      reject: [{ match: "b", fail: "inner" }],
    });
    const { lineResults } = hl.highlightDocument(["ab"]);
    const end = lineResults[0].endState;
    // The inner branch fails once under each outer alternative, plus one outer rewind.
    expect(end.branchRewinds.get(0)).toBe(3);
    expect(end.branchPoints).toHaveLength(0);
    expect(hl.tokenizeDocument(["ab"])[0].at(-1)!.scopes.map((id) => hl.ir.scopes[id])).toContain("found");
  });

  it("preserves the rewind budget across replay and keeps input states independent", () => {
    const hl = highlighter({
      main: [{ match: "a", branch_point: "choice", branch: Array(300).fill("reject") }],
      reject: [{ match: "b", fail: "choice" }],
    });
    const initial = hl.createState();
    const first = hl.highlightLine("a\n", initial).endState;
    const failed = hl.highlightLine("b\n", first);
    expect(failed.rewind!.state.branchRewinds.get(0)).toBe(1);
    expect(first.branchRewinds.size).toBe(0);
    expect(initial.branchPoints).toHaveLength(0);

    const { lineResults } = hl.highlightDocument(["a\n", "b\n"]);
    const end = lineResults[1].endState;
    expect(end.branchRewinds.get(0)).toBeGreaterThan(0);
    expect(end.branchPoints).toHaveLength(0);
  });
});
