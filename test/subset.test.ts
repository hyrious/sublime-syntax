import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.ts";
import { selectLanguages } from "../src/compiler/index.ts";
import { createEngine, createProjectIndexFor, type SyntaxEngine } from "../src/core.ts";
import { data, engine } from "../src/index.ts";

function tokens(input: SyntaxEngine, lang: string, text: string) {
  return input.tokenizeDocument(lang, text).map((line) =>
    line.map((token) => [token.start, token.end, token.scopes.map((id) => input.scopes[id])]));
}

function tokenScopes(input: SyntaxEngine, lang: string, text: string) {
  return input.tokenizeDocument(lang, text).flatMap((line) =>
    line.flatMap((token) => token.scopes.map((id) => input.scopes[id])));
}

describe("built-in language bundles", () => {
  it("keeps embedded scopes and captures without exposing their languages", () => {
    const subset = createEngine(selectLanguages(data, ["html", "HTML"]));
    const text = "<style>p { color: red }</style>\n<script>function greet() { return 42 }</script>";
    expect(subset.languages.map((l) => l.id)).toEqual(["html"]);
    expect(subset.scopes.length).toBeLessThan(engine.scopes.length);
    expect(tokens(subset, "html", text)).toEqual(tokens(engine, "html", text));
    expect(subset.extractSymbols("a.html", text)).toEqual(engine.extractSymbols("a.html", text));
    expect(() => selectLanguages(data, ["ts", "missing-language"])).toThrow("Unknown language");
  });

  it.each([
    ["ruby", "exec_query(<<~'SQL', limit, :readonly)\n  SELECT id\nSQL\ndef after; end"],
    ["ruby", "q = <<SQL\nSELECT #{id}\nSQL"],
    ["js", "sql`SELECT ${id}`"],
    ["ts", "sql`SELECT ${id}`"],
    ["jsx", "sql`SELECT ${id}`"],
    ["tsx", "sql`SELECT ${id}`"],
    ["go", "// language=sql\nq := `SELECT 1`"],
    ["md", "```sql\nSELECT 1\n```"],
  ])("selects SQL injections for %s", (lang, text) => {
    const host = createEngine(selectLanguages(data, [lang]));
    const both = createEngine(selectLanguages(data, [lang, "sql"]));
    expect(host.scopes).not.toContain("keyword.other.dml.sql");
    expect(tokens(both, lang, text)).toEqual(tokens(engine, lang, text));
    expect(tokenScopes(both, lang, text)).toContain("keyword.other.dml.sql");
    if (lang == "ruby") {
      const plain = tokenScopes(host, lang, text);
      expect(plain).toContain("string.unquoted.heredoc.ruby");
      if (text.includes("#{")) expect(plain).toContain("punctuation.section.interpolation.begin.ruby");
      else expect(host.extractSymbols("a.rb", text).map((s) => s.name)).toEqual(["after"]);
    }
  });

  it("updates the Markdown index when a fence switches languages", () => {
    const subset = createEngine(selectLanguages(data, ["md", "ts"]));
    const project = createProjectIndexFor(subset);
    const file = "guide.md";
    const code = "# Title\n```ts\nfunction example() {}\n```\n## Next";
    project.add(file, code);
    expect(project.lookup("example")).toHaveLength(1);
    const edit = { from: 1, to: 2, lines: ["```js"] };
    const symbols = project.edit(file, edit);
    expect(symbols.map((s) => s.name)).toEqual(["Title", "Next"]);
    expect(project.lookup("example")).toHaveLength(0);
    expect(symbols).toEqual(subset.extractSymbols(file, code.replace("```ts", "```js")));
    expect(tokens(subset, "md", code)).toEqual(tokens(engine, "md", code));
  });

  it("resumes Markdown after escaped pipes and preformatted HTML", () => {
    const code = ["\\!".repeat(32) + "\\|", "", "<pre>", "*literal*", "</pre>", "# Next"].join("\n");
    expect(engine.extractSymbols("a.md", code).map((s) => s.name)).toEqual(["Next"]);
  });

  it("distinguishes C from C++ by id and filename", () => {
    const subset = createEngine(selectLanguages(data, ["c", "c++"]));
    expect(subset.resolveLanguage("a.c")?.scope).toBe("source.c");
    expect(subset.resolveLanguage("a.cpp")?.scope).toBe("source.c++");
  });

  it("emits an editable bundle directly from the CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "syntax-subset-"));
    try {
      const file = join(dir, "small.mjs");
      runCli(["bundle", "ts", "go", "json", "-o", file, "--runtime", new URL("../src/core.ts", import.meta.url).href]);
      const bundle = await import(pathToFileURL(file).href);
      const project = bundle.createProjectIndex();
      project.add("a.ts", "function one() {}");
      project.edit("a.ts", { from: 0, to: 1, lines: ["function 二() {}"] });
      expect(project.lookup("二")).toHaveLength(1);
      expect(project.lookup("one")).toHaveLength(0);
      expect(bundle.languages).toHaveLength(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("retains the line cache in grammars without symbol rules", () => {
    const subset = createEngine(selectLanguages(data, ["json"]));
    const index = subset.createSymbolIndex();
    index.indexFile("a.json", "{}");
    expect(index.editFile("a.json", { from: 0, to: 1, lines: ["[]"] })).toEqual([]);
    expect(index.document("a.json")?.lines).toEqual(["[]"]);
  });
});
