# @hyrious/sublime-syntax

[Usage](#usage) | [Benchmark](#benchmark) | [Compatibility](#compatibility)
<img align="right" alt="100% AI-generated" src="https://img.shields.io/badge/100%25%20AI--generated-000000?style=flat-square">

Highlight code and search symbols in browsers and Node.js with [Sublime Text grammars](https://github.com/sublimehq/Packages) compiled to **pure JavaScript**.

## Why

The existing solutions are `syntect` (written in rust) and `shiki` (only handles TextMate grammars).
I want to make something small yet has the quality of Sublime Text for browser and Node.js.
Consider this example:

```ruby
query = <<~SQL, async: true
  SELECT name FROM #{table}
SQL
```

## Installation

```sh
npm add @hyrious/sublime-syntax
```

## Entrypoints

| Subpath | Purpose | Runtime Deps |
| --- | --- | --- |
| `.` | 28 precompiled languages, the Mariana theme, rendering and indexing | None |
| `/core` | Runtime for custom bundles, including renderers, themes and indexing | None |
| `/compiler` | Compile syntax definitions to ESM or JSON | `yaml`, `oniguruma-to-es` |

## Usage

### Highlighting

```ts
import { codeToAnsi, codeToHtml, codeToTokens } from "@hyrious/sublime-syntax";

const code = `function greet(name: string) {
  return "Hello, " + name;
}`;

const html = codeToHtml(code, { lang: "ts" });
const ansi = codeToAnsi(code, { lang: "ts" });
const tokens = codeToTokens(code, { lang: "ts" });
```

<details>
<summary>28 built-in language IDs</summary>

`bash`, `c`, `cassandra-query-language`, `cpp`, `css`, `css-go`, `dtd`, `go`, `html`, `html-go`, `javascript`, `javascript-go`, `json`, `json-go`, `jsx`, `markdown`, `mysql`, `postgresql`, `python`, `regular-expression`, `ruby`, `sql`, `t-sql`, `toml`, `tsx`, `typescript`, `xml`, `zsh`

</details>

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

### Color schemes

Map scope selectors to CSS classes or colors, or override individual rules in `mariana`.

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

Use `compileColorScheme(source)` from `@hyrious/sublime-syntax/compiler` to read token styles from a `.sublime-color-scheme` file. It supports JSONC, hex colors, HSL/HSLA, variables and alpha overrides. It ignores UI settings and dynamic foreground adjustments.

### Symbol search

`indexFiles` detects each file’s language from its name or first line. Use `lookup` for exact matches and `search` for fuzzy matches.

```ts
import { createProjectIndex, extractSymbolsFromCode, indexFiles } from "@hyrious/sublime-syntax";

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

- `add` detects the language from the filename and full text. `edit` updates a cached document and keeps its language, rules and line length limit.
- `document(file)` returns the cached result until removal. For bulk imports, use `addFiles(files, { incremental: true })` to keep line caches.
- The index skips lines longer than 10,000 UTF-16 code units by default. Pass `{ maxLineLength: Infinity }` to include them.

### Custom bundles

Use `bundle` to select built-in languages by ID, name or extension. Use `compile` for your own [`.sublime-syntax` files](https://www.sublimetext.com/docs/syntax.html). Both generate ES modules that import `@hyrious/sublime-syntax/core`.

```bash
npx @hyrious/sublime-syntax bundle js ts jsx tsx html css json --dts -o ./web.js

npx @hyrious/sublime-syntax compile path/to/Packages/Go path/to/Packages/JSON --strip-names --dts -o ./my-engine.mjs
```

```ts
import { codeToHtml, createProjectIndex, editDocument } from "./web.js";
```

HTML includes JavaScript and CSS automatically. For Markdown fences, include the languages you want to highlight, as in `bundle md ts`. Add `sql` for embedded SQL in Ruby, JavaScript, TypeScript and Go.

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

The benchmark uses [the TypeScript runtime source](./src/runtime/engine.ts) at `3dfbaca` (49.3 KiB, 1,302 lines) with the default bundle. Both edits change line 616.

| Operation | Lines parsed | Median |
| --- | ---: | ---: |
| Highlight the file with `highlightDocument` | Full file | 17.99 ms |
| Render the file as HTML with Mariana | Full file | 26.17 ms |
| Highlight and index the file in a new project | Full file | 20.62 ms |
| Rename the class and update the index | 1 | 0.021 ms |
| Replace the declaration with `/*` and update the index | 688 | 0.562 ms |

Renaming the class leaves the next line’s parser state unchanged. An unclosed comment changes the meaning of every following line, so the parser runs to the end of the file. The reparse counts include the final empty line after the trailing newline.

<details>
<summary>Benchmark setup and reproduction</summary>

Apple M3, macOS, Node.js 26.15.1 (arm64). Each median covers 101 calls after 20 warm-ups. Edits alternate between applying and reverting the change and include highlighting and symbol updates.

Run from the repository root.

```sh
npm install
npm run build
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { codeToHtml, createProjectIndex, highlightDocument } from "@hyrious/sublime-syntax";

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

The compiler supports a subset of Sublime Text’s v2 syntax format and some v1 grammars.

- **Backtracking.** The parser commits branch decisions at line boundaries. A later `fail` recovers locally.
- **Unicode.** Some keyword patterns use ASCII word boundaries. The compiler approximates expanded Unicode word classes with `ID_Continue`. JavaScript and TypeScript identifiers use `ID_Start` and `ID_Continue`.
- **Embedding.** The default bundle highlights Markdown fences, HTML scripts and styles, and SQL in Ruby heredocs, JS/TS tagged templates, and Go raw strings annotated with `// language=sql`. Other language injections in those strings are omitted.

## Examples

Run the [examples](./examples) from the repository root.

```bash
npm install
node examples/code-to-ansi.ts
node examples/code-to-html.ts
node examples/index-files.ts
```

To explore scopes in the browser, run `npm run dev` and open the **Editor** tab.

## Credits

- [Go.sublime-syntax](https://github.com/sublimehq/Packages/blob/master/Go/Go.sublime-syntax) has a brief comment about how the engine works.
- [`vscode-textmate`](https://github.com/microsoft/vscode-textmate) implements the TextMate Grammar.
- [`oniguruma-to-es`](https://github.com/slevithan/oniguruma-to-es) helps making this library in pure JavaScript.
- [`sublimate`](https://github.com/defuz/sublimate/blob/master/src/core/syntax/parser.rs) directly inspires the [`syntect`](https://github.com/trishume/syntect) project.

## License

This project's original code is released under the [Unlicense](./LICENSE.md).

The runtime's capture mapping and index remapping are based on [`oniguruma-to-es`](https://github.com/slevithan/oniguruma-to-es) (MIT). The built-in grammars come from [SublimeHQ/Packages](https://github.com/sublimehq/Packages/blob/master/LICENSE), where individual files may carry their own licenses. The built-in theme is compiled from Mariana by Sublime HQ Pty Ltd and Dmitri Voronianski.
