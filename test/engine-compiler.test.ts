import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../bin/cli.ts";
import { compileEngine, emitEngineModule } from "../src/compiler/index.ts";
import { createEngine, type SyntaxEngine } from "../src/core.ts";
import { runSyntaxTest } from "./syntax-test-runner.ts";

const fixturesDir = resolve(__dirname, "fixtures/packages");
const runtimeAbsPath = resolve(__dirname, "../src/core.ts");

const MINI_GO = `%YAML 1.2
---
name: Mini Go
scope: source.go
version: 2
file_extensions:
  - go
contexts:
  main:
    - include: comments
    - match: '\\bfunc\\b\\s+([A-Za-z_][A-Za-z0-9_]*)'
      captures:
        1: entity.name.function.go
      scope: keyword.declaration.function.go
  comments:
    - match: '//.*$'
      scope: comment.line.double-slash.go
`;

const MINI_MD = `%YAML 1.2
---
name: Mini Markdown
scope: text.html.markdown
version: 2
file_extensions:
  - md
  - markdown
contexts:
  main:
    - match: '^\`\`\`go\\s*$'
      scope: markup.raw.code-fence.markdown
      embed: scope:source.go
      embed_scope: source.go.embedded.markdown
      escape: '^\`\`\`\\s*$'
    - match: '^(#{1,6})\\s+(.+)$'
      captures:
        1: punctuation.definition.heading.markdown
        2: entity.name.section.markdown
`;

const MINI_SH = `%YAML 1.2
---
name: Mini Shell
scope: source.shell
version: 2
file_extensions:
  - sh
first_line_match: '^#!/.*\\b(ba|z)?sh\\b'
contexts:
  main:
    - match: '#.*$'
      scope: comment.line.number-sign.shell
    - match: '\\b(echo|export)\\b'
      scope: support.function.builtin.shell
`;

const HIDDEN_BASE = `%YAML 1.2
---
name: Hidden Base
scope: source.hidden
version: 2
hidden: true
file_extensions:
  - go
contexts:
  main:
    - match: 'foo'
      scope: keyword.other.hidden
`;

const GO_SYMBOL_PREF = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>scope</key>
  <string>source.go entity.name.function - comment</string>
  <key>settings</key>
  <dict>
    <key>showInSymbolList</key>
    <integer>1</integer>
  </dict>
</dict>
</plist>
`;

const MD_SYMBOL_PREF = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>scope</key>
  <string>entity.name.section.markdown</string>
  <key>settings</key>
  <dict>
    <key>showInIndexedSymbolList</key>
    <true/>
    <key>symbolTransformation</key>
    <string>s/^\\s+|\\s+$//g</string>
  </dict>
</dict>
</plist>
`;

describe("Multi-language AOT Engine Compiler", () => {
  it("compiles multiple languages with shared pools, auto-routing, cross-language embed, and symbol indexing", () => {
    const compiled = compileEngine({
      files: {
        "Packages/Go/MiniGo.sublime-syntax": MINI_GO,
        "Packages/Markdown/MiniMd.sublime-syntax": MINI_MD,
        "Packages/Shell/MiniSh.sublime-syntax": MINI_SH,
        "Packages/Hidden/Hidden.sublime-syntax": HIDDEN_BASE,
      },
      preferences: {
        "Packages/Go/Symbol List.tmPreferences": GO_SYMBOL_PREF,
        "Packages/Markdown/Symbol List.tmPreferences": MD_SYMBOL_PREF,
      },
    });

    // Hidden syntax should not be exposed as a top-level language.
    expect(compiled.languages.map((l) => l.id)).toEqual(["mini-go", "mini-markdown", "mini-shell"]);
    // Smart include flattening should have inlined `comments` and eliminated the dead context.
    expect(compiled.flattened).toBe(true);
    expect(compiled.contexts.length).toBe(3);

    const engine = createEngine(compiled);

    // Language routing by id, name, scope, extension, filename, and first_line_match.
    expect(engine.resolveLanguage("mini-go")?.scope).toBe("source.go");
    expect(engine.resolveLanguage("Mini Go")?.scope).toBe("source.go");
    expect(engine.resolveLanguage("source.go")?.id).toBe("mini-go");
    expect(engine.resolveLanguage(".md")?.id).toBe("mini-markdown");
    expect(engine.resolveLanguage("src/main.go")?.id).toBe("mini-go");
    expect(
      engine.resolveLanguage({ filename: "deploy", firstLine: "#!/usr/bin/env bash" })?.id,
    ).toBe("mini-shell");

    // Cross-language embed: Markdown embedding Go!
    const mdCode = "# Title\n```go\nfunc Hello() {}\n```\n";
    const tokens = engine.tokenizeDocument("readme.md", mdCode);
    const goFuncLineTokens = tokens[2];
    const scopeStrings = goFuncLineTokens.flatMap((t) =>
      t.scopes.map((id) => engine.scopes[id]),
    );
    expect(scopeStrings).toContain("source.go.embedded.markdown");
    expect(scopeStrings).toContain("entity.name.function.go");

    // Built-in symbol indexing across multiple languages with auto-routing.
    const index = engine.createSymbolIndex();
    index.indexFile("README.md", mdCode);
    index.indexFile("main.go", "func BuildEngine() {}\n// func Commented() {}\n");

    expect(index.lookup("Title").length).toBe(1);
    expect(index.lookup("Hello").length).toBe(1);
    expect(index.lookup("BuildEngine").length).toBe(1);
    expect(index.lookup("Commented").length).toBe(0);
    expect(index.search("BldEng")[0]?.name).toBe("BuildEngine");
  });

  it("emits executable ESM module with lazy regexes + .d.ts and JSON round-trip", async () => {
    const compiled = compileEngine({
      files: {
        "Packages/Go/MiniGo.sublime-syntax": MINI_GO,
        "Packages/Markdown/MiniMd.sublime-syntax": MINI_MD,
        "Packages/Shell/MiniSh.sublime-syntax": MINI_SH,
      },
      preferences: {
        "Packages/Go/Symbol List.tmPreferences": GO_SYMBOL_PREF,
      },
      optimize: { flattenIncludes: "all", stripNames: true },
    });

    // 1. ESM emission + dynamic import execution
    const emitted = emitEngineModule(compiled, {
      format: "esm",
      runtimeImport: runtimeAbsPath,
      emitDts: true,
    });

    // The browser builder inlines the runtime by replacing one named import.
    expect(emitted.code).toContain("import { createEngine,");
    expect(emitted.code.split(JSON.stringify(runtimeAbsPath))).toHaveLength(2);
    // Importing a bundle should not compile every syntax regex.
    expect(emitted.code).not.toContain("new RegExp(");
    expect(emitted.dts).toContain("export declare const engine: SyntaxEngine;");
    expect(emitted.dts).toContain("export declare function codeToHtml(");
    expect(emitted.dts).toContain("export declare function indexFiles(");

    const tmpDir = mkdtempSync(join(tmpdir(), "sublime-syntax-test-"));
    try {
      const modPath = join(tmpDir, "engine.mjs");
      writeFileSync(modPath, emitted.code, "utf8");
      const mod = (await import(pathToFileURL(modPath).href)) as {
        default: SyntaxEngine;
        engine: SyntaxEngine;
        codeToHtml: (code: string, opts: { lang: string }) => string;
        extractSymbols: SyntaxEngine["extractSymbols"];
        tokenizeDocument: SyntaxEngine["tokenizeDocument"];
      };

      const symbols = mod.extractSymbols("app.go", "func ServeHTTP() {}\n");
      expect(symbols.map((s) => s.name)).toEqual(["ServeHTTP"]);
      expect(mod.codeToHtml("func ServeHTTP() {}", { lang: "go" })).toContain("color:#5fb4b4");

      const tokens = mod.tokenizeDocument("script.sh", "#!/bin/zsh\necho hi\n");
      const line1Scopes = tokens[1].flatMap((t) => t.scopes.map((id) => mod.engine.scopes[id]));
      expect(line1Scopes).toContain("support.function.builtin.shell");

      // 2. Highlight-only feature pruning
      const hlOnly = emitEngineModule(compiled, {
        format: "esm",
        runtimeImport: runtimeAbsPath,
        features: ["highlight"],
        emitDts: true,
      });
      expect(hlOnly.code).not.toContain("srul:");
      expect(hlOnly.code).not.toContain("createSymbolIndex");
      expect(hlOnly.dts).not.toContain("createSymbolIndex");

      // 3. JSON round-trip
      const jsonOut = emitEngineModule(compiled, { format: "json" });
      const jsonEngine = createEngine(JSON.parse(jsonOut.code));
      expect(jsonEngine.extractSymbols("app.go", "func ServeHTTP() {}\n").map((s) => s.name)).toEqual([
        "ServeHTTP",
      ]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compiles official JSON + Go + TypeScript together into one optimized engine and preserves exact regression results", async () => {
    const files: Record<string, string> = {
      "Packages/JSON/JSON.sublime-syntax": readFileSync(
        resolve(fixturesDir, "JSON/JSON.sublime-syntax"),
        "utf8",
      ),
      "Packages/Go/Go.sublime-syntax": readFileSync(
        resolve(fixturesDir, "Go/Go.sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/JavaScript (Plain).sublime-syntax": readFileSync(
        resolve(fixturesDir, "JavaScript/JavaScript (Plain).sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/TypeScript (Plain).sublime-syntax": readFileSync(
        resolve(fixturesDir, "JavaScript/TypeScript (Plain).sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/TypeScript.sublime-syntax": readFileSync(
        resolve(fixturesDir, "JavaScript/TypeScript.sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax": readFileSync(
        resolve(fixturesDir, "JavaScript/Regular Expressions (JavaScript).sublime-syntax"),
        "utf8",
      ),
      "Packages/XML/XML.sublime-syntax": readFileSync(
        resolve(fixturesDir, "XML/XML.sublime-syntax"),
        "utf8",
      ),
    };

    const preferences: Record<string, string> = {
      "Packages/JavaScript/Symbol List.tmPreferences": readFileSync(
        resolve(fixturesDir, "JavaScript/Symbol List.tmPreferences"),
        "utf8",
      ),
    };

    const unopt = compileEngine({
      files,
      preferences,
      allowVersion1AsV2: true,
      optimize: false,
    });
    const optSmart = compileEngine({
      files,
      preferences,
      allowVersion1AsV2: true,
      optimize: { flattenIncludes: "smart", stripNames: true },
    });
    const optAll = compileEngine({
      files,
      preferences,
      allowVersion1AsV2: true,
      optimize: { flattenIncludes: "all", stripNames: true },
    });

    const esmSmart = emitEngineModule(optSmart, { runtimeImport: runtimeAbsPath });
    const esmAll = emitEngineModule(optAll, { runtimeImport: runtimeAbsPath });
    const jsonUnopt = emitEngineModule(unopt, { format: "json" });

    console.log(
      `[Multi-Lang Official Bundle (JSON+Go+TS)]\n` +
        `  unoptimized: contexts=${unopt.contexts.length}, regexes=${unopt.regexes.length}, json=${(jsonUnopt.code.length / 1024).toFixed(1)} kB\n` +
        `  smart-opt:   contexts=${optSmart.contexts.length}, regexes=${optSmart.regexes.length}, esm=${(esmSmart.code.length / 1024).toFixed(1)} kB\n` +
        `  all-flat:    contexts=${optAll.contexts.length}, regexes=${optAll.regexes.length}, esm=${(esmAll.code.length / 1024).toFixed(1)} kB`,
    );

    // Optimization should significantly reduce context count and ESM size vs raw JSON IR.
    expect(optSmart.contexts.length).toBeLessThan(unopt.contexts.length);
    expect(esmSmart.code.length).toBeLessThan(jsonUnopt.code.length * 0.65);

    // Dynamically import the emitted ESM bundle and run ALL 3 official syntax_test suites!
    const tmpDir = mkdtempSync(join(tmpdir(), "sublime-syntax-official-"));
    try {
      const modPath = join(tmpDir, "official-engine.mjs");
      writeFileSync(modPath, esmSmart.code, "utf8");
      const tLoad = performance.now();
      const mod = (await import(pathToFileURL(modPath).href)) as { engine: SyntaxEngine };
      const loadMs = performance.now() - tLoad;

      // Check every unpacked pattern, including contexts not reached by the syntax tests.
      expect(mod.engine.getHighlighter("test.json")!.ir.contexts).toEqual(optSmart.contexts);
      const jsonTest = readFileSync(resolve(fixturesDir, "JSON/syntax_test_json.json"), "utf8");
      const goTest = readFileSync(resolve(fixturesDir, "Go/syntax_test_go.go"), "utf8");
      const tsTest = readFileSync(
        resolve(fixturesDir, "JavaScript/syntax_test_typescript.ts"),
        "utf8",
      );

      const jsonRes = runSyntaxTest(mod.engine.getHighlighter("test.json")!, jsonTest);
      const goRes = runSyntaxTest(mod.engine.getHighlighter("test.go")!, goTest);
      const tsRes = runSyntaxTest(mod.engine.getHighlighter("test.ts")!, tsTest);

      console.log(
        `[Imported Official ESM Engine] load+init=${loadMs.toFixed(1)}ms | ` +
          `JSON=${jsonRes.passed}/${jsonRes.passed + jsonRes.failures.length}, ` +
          `Go=${goRes.passed}/${goRes.passed + goRes.failures.length}, ` +
          `TS=${tsRes.passed}/${tsRes.passed + tsRes.failures.length}`,
      );

      expect(jsonRes.failures).toEqual([]);
      expect(jsonRes.passed).toBe(135);
      // Line-local branches commit before a later line can disambiguate the expression.
      expect(goRes.passed).toBe(4356);
      expect(tsRes.failures.map((f) => f.assertionLine)).toEqual([432, 436, 1467, 1468]);

      // Verify `all-flat` produces the exact same pass counts too.
      const allEngine = createEngine(optAll);
      expect(runSyntaxTest(allEngine.getHighlighter("test.json")!, jsonTest).passed).toBe(135);
      expect(runSyntaxTest(allEngine.getHighlighter("test.go")!, goTest).passed).toBe(goRes.passed);
      expect(runSyntaxTest(allEngine.getHighlighter("test.ts")!, tsTest).failures).toEqual(tsRes.failures);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runs CLI end-to-end on official packages directories", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "sublime-syntax-cli-"));
    try {
      const outPath = join(tmpDir, "bundle.mjs");
      runCli([
        "compile",
        resolve(fixturesDir, "JSON"),
        resolve(fixturesDir, "Go"),
        "-o",
        outPath,
        "--runtime",
        runtimeAbsPath,
        "--dts",
        "--strip-names",
      ]);

      const mod = (await import(pathToFileURL(outPath).href)) as { engine: SyntaxEngine };
      expect(mod.engine.languages.map((l) => l.id).sort()).toEqual(["go", "json"]);
      const dts = readFileSync(join(tmpDir, "bundle.d.ts"), "utf8");
      expect(dts).toContain("export declare const engine: SyntaxEngine;");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
