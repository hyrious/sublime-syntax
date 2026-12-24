import { describe, expect, it } from "vitest";
import {
  compileSyntax,
  parseSymbolTransformations,
  parseTmPreferences,
} from "../src/compiler/index.ts";
import {
  createHighlighter,
  createSymbolIndex,
  fuzzyMatchScore,
  parseSelector,
} from "../src/core.ts";

const GO_MINI_SYNTAX = `
%YAML 1.2
---
name: GoMini
scope: source.go
version: 2

variables:
  ident: '[A-Za-z_][A-Za-z0-9_]*'

contexts:
  prototype:
    - match: '//.*$'
      scope: comment.line.double-slash.go
    - match: '/\\*'
      scope: punctuation.definition.comment.begin.go
      push:
        - meta_include_prototype: false
        - meta_scope: comment.block.go
        - match: '\\*/'
          scope: punctuation.definition.comment.end.go
          pop: true

  main:
    - match: '"'
      scope: punctuation.definition.string.begin.go
      push:
        - meta_include_prototype: false
        - meta_scope: string.quoted.double.go
        - match: '\\\\.'
          scope: constant.character.escape.go
        - match: '"'
          scope: punctuation.definition.string.end.go
          pop: true

    - match: '\\b(func)\\s+(?:\\([^)]*\\)\\s+)?({{ident}})\\s*(?=\\()'
      captures:
        1: keyword.declaration.function.go
        2: entity.name.function.go

    - match: '\\b(type)\\s+({{ident}})\\s+(struct|interface)\\b'
      captures:
        1: keyword.declaration.type.go
        2: entity.name.type.go
        3: storage.type.go

    - match: '\\b(?:package|import|return|if|else|for|range|var|const)\\b'
      scope: keyword.control.go
`;

const SYMBOL_LIST_TM_PREF = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>name</key>
  <string>Symbol List: Functions</string>
  <key>scope</key>
  <string>source.go entity.name.function - comment</string>
  <key>settings</key>
  <dict>
    <key>showInSymbolList</key>
    <integer>1</integer>
    <key>showInIndexedSymbolList</key>
    <integer>1</integer>
    <key>symbolTransformation</key>
    <string>s/^_+//g</string>
  </dict>
</dict>
</plist>
`;

describe("Symbol Indexer & tmPreferences", () => {
  it("parses .tmPreferences XML and symbolTransformation chains", () => {
    const transforms = parseSymbolTransformations("s/\\s+/ /g; s/^func\\s+//");
    expect(transforms).toHaveLength(2);
    expect("func   FooBar".replace(transforms[0].pattern, transforms[0].replacement).replace(transforms[1].pattern, transforms[1].replacement)).toBe("FooBar");

    const rule = parseTmPreferences(SYMBOL_LIST_TM_PREF, "function");
    expect(rule).not.toBeNull();
    expect(rule!.kind).toBe("function");
    expect(rule!.selector.matches(["source.go", "entity.name.function.go"])).toBe(true);
    expect(rule!.selector.matches(["source.go", "comment.line", "entity.name.function.go"])).toBe(false);
  });

  it("extracts symbols across multiple files, supports incremental updates, lookup and fuzzy search", () => {
    const ir = compileSyntax({
      entry: "Packages/Go/Go.sublime-syntax",
      files: { "Packages/Go/Go.sublime-syntax": GO_MINI_SYNTAX },
    });
    const hl = createHighlighter(ir);
    const fnRule = parseTmPreferences(SYMBOL_LIST_TM_PREF, "function")!;
    const typeRule = {
      selector: parseSelector("source.go entity.name.type - comment"),
      kind: "type",
    };
    const rules = [fnRule, typeRule];

    const index = createSymbolIndex();

    index.indexFile(
      "server.go",
      [
        "package main",
        "// func FakeInComment()",
        'const s = "func FakeInString()"',
        "type HttpServer struct {",
        "  port int",
        "}",
        "func (s *HttpServer) StartServer() error {",
        "  return nil",
        "}",
        "func __internalHelper() {}",
      ].join("\n"),
      hl,
      rules,
    );

    index.indexFile(
      "client.go",
      [
        "package main",
        "type HttpClient interface {}",
        "func ConnectServer() {}",
      ].join("\n"),
      hl,
      rules,
    );

    // Comments & strings must NOT produce symbols
    expect(index.lookup("FakeInComment")).toHaveLength(0);
    expect(index.lookup("FakeInString")).toHaveLength(0);

    // Exact lookup (Goto Definition)
    const startHits = index.lookup("StartServer");
    expect(startHits).toEqual([
      {
        name: "StartServer",
        file: "server.go",
        line: 7,
        column: 21,
        endColumn: 32,
        kind: "function",
        scope: "entity.name.function.go",
      },
    ]);

    // symbolTransformation stripped leading underscores
    expect(index.lookup("internalHelper")).toHaveLength(1);

    // Fuzzy search (Goto Symbol) with Sublime-style camelCase & recency boost
    const camelMatches = index.search("CS");
    expect(camelMatches[0]?.name).toBe("ConnectServer");

    // Recency boost: selecting StartServer elevates it over HttpServer for "Srv"
    const beforeBoost = index.search("Srv").map((m) => m.name);
    expect(beforeBoost).toContain("HttpServer");
    expect(beforeBoost).toContain("StartServer");
    index.recordSelection("StartServer");
    const afterBoost = index.search("Srv").map((m) => m.name);
    expect(afterBoost[0]).toBe("StartServer");

    // Direct fuzzyMatchScore sanity checks (camelCase & separator bonuses)
    expect(fuzzyMatchScore("CH", "createHighlighter", "CREATEHIGHLIGHTER")).toBeGreaterThan(
      fuzzyMatchScore("CH", "cached_handler_x", "CACHED_HANDLER_X") - 5,
    );
    expect(fuzzyMatchScore("ZZZ", "createHighlighter", "CREATEHIGHLIGHTER")).toBe(-Infinity);

    expect(index.stats()).toEqual({
      fileCount: 2,
      symbolCount: 5,
      uniqueSymbols: 5,
    });

    // Incremental update: modify server.go
    index.indexFile("server.go", "package main\nfunc RenamedFn() {}\n", hl, rules);
    expect(index.lookup("StartServer")).toHaveLength(0);
    expect(index.lookup("RenamedFn")).toHaveLength(1);
    expect(index.stats()).toEqual({
      fileCount: 2,
      symbolCount: 3,
      uniqueSymbols: 3,
    });

    // Remove file
    index.removeFile("client.go");
    expect(index.lookup("HttpClient")).toHaveLength(0);
    expect(index.stats()).toEqual({
      fileCount: 1,
      symbolCount: 1,
      uniqueSymbols: 1,
    });
  });

  it("preserves selector specificity when more than 32 rules share mask bits", () => {
    const hl = createHighlighter(compileSyntax({
      entry: "Go.sublime-syntax",
      files: { "Go.sublime-syntax": GO_MINI_SYNTAX },
    }));
    const rules = Array.from({ length: 33 }, () => ({
      selector: parseSelector("entity.name.type"),
      kind: "type",
    }));
    rules[31] = { selector: parseSelector("entity.name.function"), kind: "generic" };
    rules[32] = {
      selector: parseSelector("source.go & (entity.name.function | entity.name.type) - comment"),
      kind: "definition",
    };
    const entries = createSymbolIndex().indexFile("a.go", "func First() {}", hl, rules);
    expect(entries.map((e) => [e.name, e.kind])).toEqual([["First", "definition"]]);
  });

  it("benchmarks streaming indexing throughput on 5,000 lines of Go code", () => {
    const ir = compileSyntax({
      entry: "Packages/Go/Go.sublime-syntax",
      files: { "Packages/Go/Go.sublime-syntax": GO_MINI_SYNTAX },
    });
    const hl = createHighlighter(ir);
    const rules = [
      { selector: parseSelector("source.go entity.name.function"), kind: "function" },
      { selector: parseSelector("source.go entity.name.type"), kind: "type" },
    ];

    const chunk = [
      "// Service handler block",
      "type WorkerPool struct {",
      "  size int",
      "}",
      "func (w *WorkerPool) DispatchTask(id int) error {",
      '  msg := "processing task"',
      "  if id > 0 {",
      "    return nil",
      "  }",
      "  return nil",
      "}",
    ];
    // 500 blocks * 11 lines = 5,500 lines
    const lines: string[] = [];
    for (let i = 0; i < 500; i++) {
      lines.push(...chunk);
    }
    const bigFile = lines.join("\n");

    const index = createSymbolIndex();
    const t0 = performance.now();
    const entries = index.indexFile("bench.go", bigFile, hl, rules);
    const elapsedMs = performance.now() - t0;
    const linesPerSec = Math.round((lines.length / elapsedMs) * 1000);

    console.log(
      `[Indexer Benchmark] ${lines.length} lines, ${entries.length} symbols in ${elapsedMs.toFixed(1)} ms (${linesPerSec.toLocaleString()} lines/sec)`,
    );

    expect(entries).toHaveLength(1000);
    expect(elapsedMs).toBeLessThan(5000);
  });
});
