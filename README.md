<h1>
  <img align="right" alt="100% AI-generated" src="https://img.shields.io/badge/100%25%20AI--generated-000000?style=flat-square">
  <a href="./LICENSE.md"><img align="right" alt="License: Unlicense" src="https://img.shields.io/badge/license-Unlicense-blue?style=flat-square"></a>
  @hyrious/sublime-syntax
</h1>

Use [Sublime Text’s grammars](https://github.com/sublimehq/Packages) for syntax highlighting and symbol search in **pure JavaScript**.

The priority is to bring the quality of Sublime Text’s highlighting to browsers and Node.js. Peak throughput is secondary. Consider this Ruby snippet.

```ruby
query = <<~SQL
  SELECT name FROM #{table}
SQL
```

The Ruby grammar recognizes the heredoc, the SQL grammar highlights `SELECT`, and `#{table}` switches back to Ruby. The same scopes that drive highlighting also power token inspection and symbol search.

The compiler translates [`.sublime-syntax` definitions](https://www.sublimetext.com/docs/syntax.html) and their regular expressions ahead of time. The runtime uses JavaScript’s built-in `RegExp` and needs no WebAssembly, native bindings, or external dependencies.

[Usage](#usage) | [Benchmark](#benchmark) | [Compatibility](#compatibility)

This package is unpublished. Run `npm install` and `npm run build` in a checkout to try the examples locally. To explore the scopes in the browser, run `npm run dev` and open the **Editor** tab.

## Entrypoints

| Subpath | Purpose | Runtime Deps |
| --- | --- | --- |
| `@hyrious/sublime-syntax` | 28 precompiled languages, the Mariana theme, rendering and indexing | None |
| `@hyrious/sublime-syntax/core` | Runtime for custom bundles, including renderers, themes and indexing | None |
| `@hyrious/sublime-syntax/compiler` | Compile syntax definitions to ESM or JSON | `yaml`, `oniguruma-to-es` |

## Usage

### Highlighting (`codeToHtml` / `codeToAnsi` / `codeToTokens`)

Comes with 28 precompiled languages based on `sublimehq/Packages` (`typescript`, `tsx`, `javascript`, `jsx`, `go`, `python`, `ruby`, `bash`, `zsh`, `json`, `html`, `markdown`, `css`, `xml`, `toml`, `sql`, `c`, `c++`, etc.) and a built-in **Mariana** color scheme:

```ts
import { codeToAnsi, codeToHtml, codeToTokens } from "@hyrious/sublime-syntax";

const code = `function greet(name: string) {
  return "Hello, " + name;
}`;

const html = codeToHtml(code, { lang: "ts" });
const ansi = codeToAnsi(code, { lang: "ts" });
const tokens = codeToTokens(code, { lang: "ts" });
```

### Editing a document

Pass the previous result to reuse unchanged lines. The returned `from` and `to` delimit the reparsed range in the new document, using zero-based lines and an exclusive end.

```ts
import { editDocument, highlightDocument } from "@hyrious/sublime-syntax";

const first = highlightDocument("ts", "const a = 1;\nconst b = 2;");
const next = highlightDocument("ts", "const a = 3;\nconst b = 2;", first);
// next.from == 0, next.to == 1

const edited = editDocument(next, { from: 1, to: 2, lines: ["const b = 4;"] });
```

If the editor already knows the change range, use `editDocument` to skip the full text comparison. Replace whole lines in the old range `[from, to)` with strings without LF terminators. Use equal endpoints to insert lines or an empty array to delete them.

Treat snapshots as immutable. Parsing stops once the unchanged suffix has the same incoming parser state. Editing a multiline comment can invalidate the rest of the file. Copying line references still takes linear time.

### Custom Color Scheme (`selector -> class / color`)

Pass a simple `selector -> CSS class` or `selector -> #color` map, or extend `mariana`:

```ts
import { codeToHtml, extendTheme, mariana } from "@hyrious/sublime-syntax";

// Class-based output (no inline styles)
const classHtml = codeToHtml(`def add(a, b):\n    return a + b`, {
  lang: "python",
  inlineStyle: false,
  theme: {
    "keyword, storage.type": "hl-kw",
    "entity.name.function": "hl-fn",
    "variable.parameter": "hl-param",
  },
});

// Override Mariana rules
const myTheme = extendTheme(mariana, {
  keyword: "#ff79c6",
  comment: { color: "#6272a4", fontStyle: "italic" },
});
```

Rules compete independently for foreground, background, font style and CSS class. A TypeScript token inside a Markdown fence can keep the fence background while using its own text color.

For build-time conversion, `compileColorScheme(source)` from `@hyrious/sublime-syntax/compiler` reads the subset of `.sublime-color-scheme` used for Mariana token styles. It handles JSONC, hex colors, HSL/HSLA, variables and alpha overrides. It skips UI settings and dynamic foreground adjustments. Run `node scripts/build-mariana.ts Mariana.sublime-color-scheme` to regenerate the built-in theme.

### Symbol Indexing (`indexFiles` / `createProjectIndex` / `extractSymbolsFromCode`)

Zero-AST symbol extraction and fuzzy search powered by Sublime Text scopes and `.tmPreferences`:

```ts
import { createProjectIndex, extractSymbolsFromCode, indexFiles } from "@hyrious/sublime-syntax";

// One-liner multi-file index (auto-routes languages by filename / first line)
const index = indexFiles({
  "src/app.ts": `export interface UserProfile { id: string }\nexport function fetchUser() {}`,
  "cmd/main.go": `package main\nfunc StartDaemon() {}`,
  "scripts/run.py": `class DataLoader:\n    def load_batch(self): pass`,
});

index.lookup("UserProfile");
index.search("StrtDmn"); // -> [{ name: "StartDaemon", file: "cmd/main.go", ... }]

// Incremental project index
const project = createProjectIndex();
project.add("src/util.ts", "export function parseUrl() {}");
project.edit("src/util.ts", { from: 0, to: 1, lines: ["export function parseURL() {}"] });
const highlighted = project.document("src/util.ts");
project.remove("src/util.ts");

// Single snippet
const symbols = extractSymbolsFromCode("func Build() {}", { lang: "go" });
```

Use `add` with the full text or `edit` with a line range. Both share one parsing pass for highlighting and symbol extraction. `edit` requires a cached document and keeps its language, rules and line length limit. Use `add` to detect the language again. `document(file)` returns the cached result until removal. The index skips lines longer than 10,000 UTF-16 code units by default. Use `{ maxLineLength: Infinity }` for full highlighting. Bulk `addFiles` and `indexFiles` discard line caches by default. Use `addFiles(files, { incremental: true })` to keep them.

### Custom AOT Bundles (`@hyrious/sublime-syntax/compiler` + `@hyrious/sublime-syntax/core`)

Use `bundle` to select languages from the installed package by ID, name or extension. HTML always includes JavaScript and CSS for script and style tags. Markdown fences use only the languages you select. For example, `bundle md ts` highlights TypeScript fences and treats other fences as plain code. Similarly, `bundle ruby sql` highlights SQL heredocs, while `bundle ruby` keeps ordinary heredoc highlighting and interpolation. Selecting `sql` also enables SQL injection in JS/TS and Go. Generated modules import `@hyrious/sublime-syntax/core` and support the same highlighting and incremental indexing calls as the default engine.

```bash
# Build from the checked-out repository
npm run build
node dist/cli.js bundle ts go json --dts -o ./my-engine.js

# With the package installed, create a Web bundle without downloading grammars
npx sublime-syntax bundle js ts jsx tsx html css json --dts -o ./web.js

# Compile custom language directories into an ESM module that imports the core runtime
npx sublime-syntax compile path/to/Packages/Go path/to/Packages/JSON --strip-names --dts -o ./my-engine.mjs

# Rebuild the bundled official core languages (cached under .cache/sublimehq-packages)
npm run build:packages

# Compare against upstream syntax tests. Intentional differences produce a nonzero exit code.
npm run test:packages
```

```ts
// Swap from the default 28-language bundle to your custom AOT bundle in one line:
import { codeToHtml, createProjectIndex, editDocument } from "./web.js";
```

Use `selectLanguages` in a build script to generate a module from precompiled data.

```ts
import { data } from "@hyrious/sublime-syntax";
import { emitEngineModule, selectLanguages } from "@hyrious/sublime-syntax/compiler";

const web = selectLanguages(data, ["js", "ts", "html", "css"]);
const { code } = emitEngineModule(web);
```

To compile source grammars directly, supply YAML and optional symbol preferences.

```ts
import { compileEngine, emitEngineModule } from "@hyrious/sublime-syntax/compiler";

const compiled = compileEngine({
  files: { "Packages/Go/Go.sublime-syntax": goYaml },
  preferences: { "Packages/Go/Symbol List.tmPreferences": goPrefXml },
});
const { code, dts } = emitEngineModule(compiled, { emitDts: true });
```

## Benchmark

How much work does a single edit trigger? These measurements use [the TypeScript runtime source](./src/runtime/engine.ts) at `3dfbaca` (49.3 KiB, 1,302 lines) with the default bundle. Both edits change line 616.

| Operation | Lines parsed | Median |
| --- | ---: | ---: |
| Highlight the file with `highlightDocument` | Full file | 17.99 ms |
| Render the file as HTML with Mariana | Full file | 26.17 ms |
| Highlight and index the file in a new project | Full file | 20.62 ms |
| Rename the class and update the index | 1 | 0.021 ms |
| Replace the declaration with `/*` and update the index | 688 | 0.562 ms |

Renaming the class leaves the next line’s parser state unchanged. An unclosed comment changes the meaning of every following line, so the parser runs to the end of the file. The reparse counts include the final empty line after the trailing newline.

Measured on an Apple M3 running macOS with Node.js 26.15.1 (arm64). Each row reports the median of 101 calls after 20 warm-ups. Edit timings include highlighting and symbol updates, alternating the edit and its reversal. File I/O, module loading, and browser layout are outside the timings.

<details>
<summary>Reproduce the benchmark from the repository root</summary>

```sh
npm run build
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { codeToHtml, createProjectIndex, highlightDocument } from "./dist/index.js";

const file = "src/runtime/engine.ts";
const source = readFileSync(file, "utf8");
const lines = source.split("\n");
const from = lines.findIndex(line => line.startsWith("export class RuntimeHighlighter "));

function measure(label, run) {
  const samples = [];
  for (let i = 0; i < 121; i++) {
    const start = performance.now();
    run(i);
    const ms = performance.now() - start;
    if (i >= 20) samples.push(ms);
  }
  samples.sort((a, b) => a - b);
  console.log(label, samples[50].toFixed(3), "ms");
}

measure("Highlight", () => highlightDocument("ts", source));
measure("HTML", () => codeToHtml(source, { lang: "ts" }));
measure("Index", () => createProjectIndex().add(file, source));

for (const replacement of [lines[from].replace("RuntimeHighlighter", "ExampleHighlighter"), "/*"]) {
  const project = createProjectIndex();
  project.add(file, source);
  measure(replacement, i => project.edit(file, {
    from, to: from + 1, lines: [i % 2 ? lines[from] : replacement],
  }));
  const doc = project.document(file);
  console.log(doc.to - doc.from, "lines reparsed");
}
JS
```

</details>

## Compatibility

This is an independent implementation of a subset of Sublime Text’s v2 syntax format. It also accepts some v1 grammars. Three differences matter when choosing or adapting a grammar.

- **Backtracking.** The parser commits branch decisions at line boundaries. A later `fail` recovers locally.
- **Unicode.** Some keyword patterns use ASCII word boundaries. The compiler approximates expanded Unicode word classes with `ID_Continue`. JavaScript and TypeScript identifiers use `ID_Start` and `ID_Continue`.
- **Embedding.** The default bundle highlights Markdown fences, HTML scripts and styles, and SQL in Ruby heredocs, JS/TS tagged templates, and Go raw strings annotated with `// language=sql`. Other language injections in those strings are omitted.

## Examples

Runnable scripts in [`examples/`](./examples):

```bash
node examples/code-to-ansi.ts
node examples/code-to-html.ts
node examples/index-files.ts
```

## Docs

- [POC 路线图与能力追踪](./docs/poc-roadmap.md)
- [`.sublime-syntax` 高亮引擎心智模型](./docs/sublime-syntax-mental-model.md)

## Credits

- [Go.sublime-syntax](https://github.com/sublimehq/Packages/blob/master/Go/Go.sublime-syntax) has a brief comment about how the engine works.
- [`vscode-textmate`](https://github.com/microsoft/vscode-textmate) implements the TextMate Grammar.
- [`oniguruma-to-es`](https://github.com/slevithan/oniguruma-to-es) helps making this library in pure JavaScript.
- [`sublimate`](https://github.com/defuz/sublimate/blob/master/src/core/syntax/parser.rs) directly inspires the [`syntect`](https://github.com/trishume/syntect) project.

## License

This project's original code is released under the [Unlicense](./LICENSE.md).

The runtime's capture mapping and index remapping are based on [`oniguruma-to-es`](https://github.com/slevithan/oniguruma-to-es) (MIT). The built-in grammars come from [SublimeHQ/Packages](https://github.com/sublimehq/Packages/blob/master/LICENSE), where individual files may carry their own licenses. The built-in theme is compiled from Mariana by Sublime HQ Pty Ltd and Dmitri Voronianski.
