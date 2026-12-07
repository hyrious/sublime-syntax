import { describe, expect, it } from "vitest";
import {
  codeToAnsi,
  codeToHtml,
  codeToTokens,
  createProjectIndex,
  extendTheme,
  extractSymbolsFromCode,
  getDefaultEngine,
  indexFiles,
  mariana,
} from "../src/prebuilt/index.ts";

describe("High-level Shiki-like & Indexer APIs (prebuilt core engine)", () => {
  it("loads prebuilt official core languages", () => {
    const engine = getDefaultEngine();
    const ids = engine.languages.map((l) => l.id);
    expect(ids).toContain("typescript");
    expect(ids).toContain("javascript");
    expect(ids).toContain("go");
    expect(ids).toContain("python");
    expect(ids).toContain("json");
    expect(ids).toContain("html");
    expect(ids).toContain("css");
    expect(ids).toContain("toml");
    expect(ids).toContain("sql");
    expect(ids).toContain("c");
  });

  it("highlights code to HTML with default Mariana theme", () => {
    const html = codeToHtml(`function greet(name: string) {\n  return "Hello " + name;\n}`, {
      lang: "ts",
    });

    expect(html).toContain('<pre class="sublime-syntax" style="background-color:#303841;color:#d8dee9"><code>');
    // `function` keyword in Mariana purple
    expect(html).toContain('color:#c695c6');
    // `greet` function name in Mariana blue
    expect(html).toContain('color:#6699cc');
    // `"Hello "` string in Mariana green
    expect(html).toContain('color:#99c794');
    expect(html).toContain("greet");
  });

  it("supports simplified selector -> CSS class mapping and extendTheme()", () => {
    const html = codeToHtml(`def add(a, b):\n    return a + b`, {
      lang: "python",
      theme: {
        "keyword, storage.type": "hl-kw",
        "entity.name.function": "hl-fn",
        "variable.parameter": "hl-param",
      },
      inlineStyle: false,
    });

    expect(html).toContain('<span class="hl-kw">def</span>');
    expect(html).toContain('<span class="hl-fn">add</span>');
    expect(html).toContain('<span class="hl-param">a</span>');
    expect(html).not.toContain("style=");

    const customTheme = extendTheme(mariana, {
      "keyword": "#ff00ff",
    });
    const customHtml = codeToHtml(`return 42;`, {
      lang: "js",
      theme: customTheme,
    });
    expect(customHtml).toContain("color:#ff00ff");
  });

  it("highlights code to 24-bit ANSI and structured tokens", () => {
    const ansi = codeToAnsi(`func main() {\n\tfmt.Println(123)\n}`, { lang: "go" });
    // Contains TrueColor ANSI escape sequences and reset codes.
    expect(ansi).toContain("\x1b[");
    expect(ansi).toContain("\x1b[0m");
    expect(ansi).toContain("main");

    const lines = codeToTokens(`{"key": 42, "ok": true}`, { lang: "json" });
    expect(lines.length).toBe(1);
    const numTok = lines[0].find((t) => t.content == "42");
    expect(numTok?.color).toBe("#f9ae58");
    const boolTok = lines[0].find((t) => t.content == "true");
    expect(boolTok?.color).toBe("#ec5f66");
  });

  it("provides simplified single-file and multi-file project symbol indexing", () => {
    const goSymbols = extractSymbolsFromCode(
      `package main\nfunc BuildServer() {}\ntype Router struct{}\n`,
      { lang: "go" },
    );
    expect(goSymbols.map((s) => s.name)).toContain("BuildServer");

    const index = indexFiles({
      "src/app.ts": `export interface UserProfile { id: string }\nexport function fetchUser() {}\n`,
      "cmd/main.go": `package main\nfunc StartDaemon() {}\n`,
      "scripts/run.py": `class DataLoader:\n    def load_batch(self):\n        pass\n`,
    });

    expect(index.lookup("UserProfile").length).toBe(1);
    expect(index.lookup("fetchUser").length).toBe(1);
    expect(index.lookup("StartDaemon").length).toBe(1);
    expect(index.lookup("DataLoader").length).toBe(1);
    expect(index.lookup("load_batch").length).toBe(1);

    const searchHits = index.search("StrtDmn");
    expect(searchHits[0]?.name).toBe("StartDaemon");
    expect(index.stats().fileCount).toBe(3);

    // Incremental update & remove via createProjectIndex
    const proj = createProjectIndex();
    proj.add("a.ts", "function alpha() {}");
    expect(proj.lookup("alpha").length).toBe(1);
    proj.remove("a.ts");
    expect(proj.lookup("alpha").length).toBe(0);
  });
});
