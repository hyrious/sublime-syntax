import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compileSyntax } from "../src/compiler/index.ts";
import {
  createHighlighter,
  createSymbolIndex,
  parseSelector,
} from "../src/core.ts";
import { runSyntaxTest } from "./syntax-test-runner";

const fixturesDir = resolve(__dirname, "fixtures/packages");

describe("Official SublimeHQ/Packages v2 regression", () => {
  it("passes official JSON/syntax_test_json.json", () => {
    const jsonSyntax = readFileSync(
      resolve(fixturesDir, "JSON/JSON.sublime-syntax"),
      "utf8",
    );
    const jsonTest = readFileSync(
      resolve(fixturesDir, "JSON/syntax_test_json.json"),
      "utf8",
    );

    const ir = compileSyntax({
      entry: "Packages/JSON/JSON.sublime-syntax",
      files: { "Packages/JSON/JSON.sublime-syntax": jsonSyntax },
    });
    const hl = createHighlighter(ir);
    const result = runSyntaxTest(hl, jsonTest);

    if (result.failures.length > 0) {
      console.log(
        `JSON failures (${result.failures.length}, passed ${result.passed}):\n` +
          result.failures
            .slice(0, 15)
            .map((f) => `  [assert L${f.assertionLine}] ${f.message}`)
            .join("\n"),
      );
    }

    expect(result.failures).toEqual([]);
    expect(result.passed).toBeGreaterThan(50);
  });

  it("compiles and runs official Go/Go.sublime-syntax on 6,190-line syntax_test_go.go + indexes symbols", () => {
    const goSyntax = readFileSync(
      resolve(fixturesDir, "Go/Go.sublime-syntax"),
      "utf8",
    );
    const goTest = readFileSync(
      resolve(fixturesDir, "Go/syntax_test_go.go"),
      "utf8",
    );

    const tCompile = performance.now();
    const ir = compileSyntax({
      entry: "Packages/Go/Go.sublime-syntax",
      files: { "Packages/Go/Go.sublime-syntax": goSyntax },
    });
    const compileMs = performance.now() - tCompile;

    const hl = createHighlighter(ir);
    const tTest = performance.now();
    const result = runSyntaxTest(hl, goTest);
    const testMs = performance.now() - tTest;

    const totalAssertions = result.passed + result.failures.length;
    const passRate = totalAssertions > 0 ? (result.passed / totalAssertions) * 100 : 0;

    console.log(
      `[Official Go] compile=${compileMs.toFixed(1)}ms (${ir.contexts.length} contexts, ${ir.regexes.length} regexes) | syntax_test: ${result.passed}/${totalAssertions} passed (${passRate.toFixed(1)}%) in ${testMs.toFixed(1)}ms`,
    );

    if (result.failures.length > 0) {
      console.log(
        `First 15 Go failures:\n` +
          result.failures
            .slice(0, 15)
            .map((f) => `  [assert L${f.assertionLine}] ${f.message}`)
            .join("\n"),
      );
    }

    // Benchmark streaming indexer on the full 6,190-line Go file using the official 1,765-line grammar
    const rules = [
      { selector: parseSelector("source.go entity.name.function - comment"), kind: "function" },
      { selector: parseSelector("source.go entity.name.type - comment"), kind: "type" },
    ];
    const index = createSymbolIndex();
    const tIdx = performance.now();
    const symbols = index.indexFile("syntax_test_go.go", goTest, hl, rules);
    const idxMs = performance.now() - tIdx;
    const lineCount = goTest.split("\n").length;
    const linesPerSec = Math.round((lineCount / idxMs) * 1000);

    console.log(
      `[Official Go Indexer] ${lineCount} lines, ${symbols.length} symbols in ${idxMs.toFixed(1)}ms (${linesPerSec.toLocaleString()} lines/sec)`,
    );

    expect(ir.contexts.length).toBeGreaterThan(50);
    expect(symbols.length).toBeGreaterThan(20);
    expect(passRate).toBeGreaterThan(90);
  });

  it("compiles and runs official TypeScript.sublime-syntax (3-level extends chain) on syntax_test_typescript.ts", () => {
    const jsDir = resolve(fixturesDir, "JavaScript");
    const files: Record<string, string> = {
      "Packages/JavaScript/JavaScript (Plain).sublime-syntax": readFileSync(
        resolve(jsDir, "JavaScript (Plain).sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/TypeScript (Plain).sublime-syntax": readFileSync(
        resolve(jsDir, "TypeScript (Plain).sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/TypeScript.sublime-syntax": readFileSync(
        resolve(jsDir, "TypeScript.sublime-syntax"),
        "utf8",
      ),
      "Packages/JavaScript/Regular Expressions (JavaScript).sublime-syntax": readFileSync(
        resolve(jsDir, "Regular Expressions (JavaScript).sublime-syntax"),
        "utf8",
      ),
      "Packages/XML/XML.sublime-syntax": readFileSync(
        resolve(fixturesDir, "XML/XML.sublime-syntax"),
        "utf8",
      ),
    };
    const tsTest = readFileSync(resolve(jsDir, "syntax_test_typescript.ts"), "utf8");

    const tCompile = performance.now();
    const ir = compileSyntax({
      entry: "Packages/JavaScript/TypeScript.sublime-syntax",
      files,
      allowVersion1AsV2: true,
    });
    const compileMs = performance.now() - tCompile;

    const hl = createHighlighter(ir);
    const tTest = performance.now();
    const result = runSyntaxTest(hl, tsTest);
    const testMs = performance.now() - tTest;

    const totalAssertions = result.passed + result.failures.length;
    const passRate = totalAssertions > 0 ? (result.passed / totalAssertions) * 100 : 0;

    console.log(
      `[Official TS] compile=${compileMs.toFixed(1)}ms (${ir.contexts.length} contexts, ${ir.regexes.length} regexes) | syntax_test: ${result.passed}/${totalAssertions} passed (${passRate.toFixed(1)}%) in ${testMs.toFixed(1)}ms`,
    );

    if (result.failures.length > 0) {
      console.log(
        `First 15 TS failures:\n` +
          result.failures
            .slice(0, 15)
            .map((f) => `  [assert L${f.assertionLine}] ${f.message}`)
            .join("\n"),
      );
    }

    expect(ir.contexts.length).toBeGreaterThan(100);
    expect(passRate).toBeGreaterThan(85);
  });
});
