import { describe, expect, it } from "vitest";
import { createProjectIndex, extractSymbols, highlightDocument } from "../src/index.ts";

describe("incremental documents", () => {
  it("reuses the suffix as soon as the incoming state matches", () => {
    const file = "a.ts";
    const project = createProjectIndex();
    const code = "function a() {}\nfunction b() {}\nfunction c() {}";
    const entries = project.add(file, code);
    const before = project.document(file)!;
    const next = project.add(file, code.replace("b()", "renamed()"));
    const after = project.document(file)!;
    expect([after.from, after.to]).toEqual([1, 2]);
    expect(after.lineResults[2]).toBe(before.lineResults[2]);
    expect(next[2]).toBe(entries[2]);
    expect(project.lookup("b")).toEqual([]);
    expect(project.lookup("renamed")[0].line).toBe(2);
    project.remove(file);
    expect(project.document(file)).toBeUndefined();
    expect(project.stats().symbolCount).toBe(0);
  });

  it.each([
    ["a.go", "package a", "func F() {}", "/*", "*/"],
    ["a.py", "pass", "def f(): pass", "'''", "'''"],
    ["a.html", "<div>", "<script>function f(){}</script>", "<!--", "-->"],
    ["a.ts", "const x = 1", "function f() {}", "/*", "*/"],
    ["a.rb", "x = 1", "def f; end", "x = <<END", "END"],
  ])("matches a fresh scan after edits in %s", (file, head, body, open, close) => {
    const index = createProjectIndex();
    for (const lines of [
      [head, body, body], [head, open, body, close, body], [head, open, body, body],
      [head, body], [body], [body, body, body], [head, body, ""], [""], [body],
    ]) {
      const text = lines.join("\n");
      const entries = index.add(file, text);
      const expected = extractSymbols(file, text);
      expect(entries).toEqual(expected);
      expect(index.document(file)!.lineResults).toEqual(highlightDocument({ filename: file }, text).lineResults);
      expect(index.stats().symbolCount).toBe(expected.length);
      for (const entry of expected) {
        expect(index.lookup(entry.name)).toEqual(expected.filter((e) => e.name == entry.name));
      }
    }
  });

  it("invalidates cached delimiter captures even when the context is unchanged", () => {
    const original = "x = <<HERE\ntext\nHERE\ndef f; end\nTHERE";
    const edited = original.replace("<<HERE", "<<THERE");
    const before = highlightDocument("ruby", original);
    const after = highlightDocument("ruby", edited, before);
    expect(after.to).toBeGreaterThan(2);
    expect(after.lineResults).toEqual(highlightDocument("ruby", edited).lineResults);
  });

  it.each([
    ["a.go", "func 测试() {}"],
    ["a.ts", "function 测试() {}"],
    ["a.rb", "def 测试\nend"],
    ["a.py", "def 测试(): pass"],
  ])("indexes Unicode identifiers in %s", (file, text) => {
    expect(extractSymbols(file, text).map((entry) => entry.name)).toContain("测试");
  });

  it("resets the cache when switching languages or symbol rules", () => {
    const index = createProjectIndex();
    const text = "function greet() {}";
    index.add("example", text, { lang: "js" });
    expect(index.lookup("greet")).toHaveLength(1);
    index.add("example", text, { lang: "json" });
    expect(index.lookup("greet")).toHaveLength(0);
    index.add("example", text, { lang: "js", rules: [] });
    expect(index.document("example")?.lines).toEqual([text]);
    expect(index.lookup("greet")).toHaveLength(0);
  });

  it("does not retain bulk documents unless requested", () => {
    const index = createProjectIndex();
    index.addFiles({ "a.go": "func F() {}" });
    expect(index.document("a.go")).toBeUndefined();
    index.addFiles({ "a.go": "func F() {}" }, { incremental: true });
    expect(index.document("a.go")).toBeDefined();
  });
});
