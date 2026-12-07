import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { compileSyntax, parseTmPreferences } from "../src/compiler/index.ts";
import {
  createHighlighter,
  createSymbolIndex,
  parseSelector,
  type Highlighter,
  type SymbolRule,
} from "../src/core.ts";

const MD_SYNTAX = `
%YAML 1.2
---
name: Markdown
scope: text.html.markdown
version: 2

contexts:
  main:
    - match: '^\`\`\`'
      push:
        - meta_scope: markup.raw.block.markdown
        - match: '^\`\`\`\\s*$'
          pop: true
    - match: '^(#{1,6})\\s+(.+)$'
      captures:
        1: punctuation.definition.heading.markdown
        2: entity.name.section.markdown
`;

interface LanguageConfig {
  readonly name: string;
  readonly highlighter: Highlighter;
  readonly rules: readonly SymbolRule[];
}

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".cache",
  "coverage",
]);

function walkFiles(dir: string, out: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        walkFiles(join(dir, entry.name), out);
      }
    } else if (entry.isFile()) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

function createLanguages(packagesDir: string): Map<string, LanguageConfig> {
  const map = new Map<string, LanguageConfig>();

  // Official TypeScript (3-level extends chain: TypeScript -> TypeScript (Plain) -> JavaScript (Plain)).
  const jsDir = resolve(packagesDir, "JavaScript");
  const tsHl = createHighlighter(
    compileSyntax({
      entry: "Packages/JavaScript/TypeScript.sublime-syntax",
      allowVersion1AsV2: true,
      files: {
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
      },
    }),
  );

  const officialInterfaceRule = parseTmPreferences(
    readFileSync(resolve(jsDir, "Symbol List.tmPreferences"), "utf8"),
    "interface",
  );
  const tsRules: SymbolRule[] = [
    { selector: parseSelector("source.ts entity.name.function - comment"), kind: "function" },
    { selector: parseSelector("source.ts entity.name.class - comment"), kind: "class" },
    { selector: parseSelector("source.ts entity.name.type - comment"), kind: "type" },
  ];
  if (officialInterfaceRule != null) {
    tsRules.push(officialInterfaceRule);
  }

  const tsConfig: LanguageConfig = {
    name: "TypeScript (Official)",
    highlighter: tsHl,
    rules: tsRules,
  };
  map.set(".ts", tsConfig);
  map.set(".mts", tsConfig);
  map.set(".js", tsConfig);
  map.set(".mjs", tsConfig);

  // Official Go syntax.
  const goYaml = readFileSync(resolve(packagesDir, "Go/Go.sublime-syntax"), "utf8");
  const goHl = createHighlighter(
    compileSyntax({
      entry: "Packages/Go/Go.sublime-syntax",
      files: { "Packages/Go/Go.sublime-syntax": goYaml },
    }),
  );
  map.set(".go", {
    name: "Go (Official)",
    highlighter: goHl,
    rules: [
      { selector: parseSelector("source.go entity.name.function - comment"), kind: "function" },
      { selector: parseSelector("source.go entity.name.type - comment"), kind: "type" },
    ],
  });

  // Markdown headings.
  const mdHl = createHighlighter(
    compileSyntax({
      entry: "Packages/Markdown/Markdown.sublime-syntax",
      files: { "Packages/Markdown/Markdown.sublime-syntax": MD_SYNTAX },
    }),
  );
  map.set(".md", {
    name: "Markdown",
    highlighter: mdHl,
    rules: [
      { selector: parseSelector("entity.name.section.markdown - markup.raw"), kind: "heading" },
    ],
  });

  return map;
}

function main() {
  const args = process.argv.slice(2);
  let targetDir = process.cwd();
  let query: string | undefined = undefined;

  if (args.length == 1) {
    try {
      if (statSync(args[0]).isDirectory()) {
        targetDir = resolve(args[0]);
      } else {
        query = args[0];
      }
    } catch {
      query = args[0];
    }
  } else if (args.length >= 2) {
    targetDir = resolve(args[0]);
    query = args.slice(1).join(" ");
  }

  const packagesDir = resolve(import.meta.dirname, "../test/fixtures/packages");
  const tInit = performance.now();
  const langs = createLanguages(packagesDir);
  const initMs = performance.now() - tInit;

  const allFiles = walkFiles(targetDir);
  const index = createSymbolIndex();

  let indexedFiles = 0;
  let totalLines = 0;
  const kindCounts = new Map<string, number>();

  const tScan = performance.now();
  for (const absPath of allFiles) {
    const ext = extname(absPath).toLowerCase();
    const lang = langs.get(ext);
    if (lang == null) continue;

    const relPath = relative(targetDir, absPath);
    const content = readFileSync(absPath, "utf8");
    totalLines += content.split("\n").length;
    const entries = index.indexFile(relPath, content, lang.highlighter, lang.rules);
    indexedFiles++;

    for (let i = 0; i < entries.length; i++) {
      const k = entries[i].kind ?? "symbol";
      kindCounts.set(k, (kindCounts.get(k) ?? 0) + 1);
    }
  }
  const scanMs = performance.now() - tScan;
  const stats = index.stats();
  const linesPerSec = Math.round((totalLines / Math.max(scanMs, 0.1)) * 1000);

  console.log(`Workspace: ${targetDir}`);
  console.log(
    `Compiled official grammars in ${initMs.toFixed(1)}ms | Indexed ${indexedFiles} files (${totalLines.toLocaleString()} lines) -> ${stats.symbolCount} symbols (${stats.uniqueSymbols} unique) in ${scanMs.toFixed(1)}ms (${linesPerSec.toLocaleString()} lines/sec)`,
  );

  const breakdown = [...kindCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k}=${n}`)
    .join(", ");
  console.log(`Breakdown: ${breakdown}`);

  if (query != null) {
    const exact = index.lookup(query);
    if (exact.length > 0) {
      console.log(`\nExact definition(s) for "${query}":`);
      for (const e of exact) {
        console.log(`  [${e.kind ?? "sym"}] ${e.name}  ${e.file}:${e.line}:${e.column}`);
      }
    }

    const fuzzy = index.search(query, 15);
    console.log(`\nTop fuzzy matches for "${query}" (${fuzzy.length}):`);
    for (const e of fuzzy) {
      console.log(`  [${e.kind ?? "sym"}] ${e.name}  ${e.file}:${e.line}:${e.column}`);
    }
  } else {
    console.log(`\nTip: pass a symbol query to search, e.g.: npm run index -- cH`);
  }
}

main();
