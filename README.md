<h1>
  <img align="right" alt="100% AI-generated" src="https://img.shields.io/badge/100%25%20AI--generated-000000?style=flat-square">
  @hyrious/sublime-syntax
</h1>

JavaScript / TypeScript syntax highlighter, symbol indexer, and AOT compiler for [Sublime Text `.sublime-syntax` (v2)](https://www.sublimetext.com/docs/syntax.html) definitions (with partial v1 compatibility) — pure JS, zero WASM, zero runtime dependencies.

> [!IMPORTANT]
> Code in this project does not reflect the real implementation in Sublime Text.\
> **Not published**, use at your own risk.

## Entrypoints

| Subpath | Purpose | Runtime Deps |
| --- | --- | --- |
| `@hyrious/sublime-syntax` | **Batteries-included default** — 28 precompiled languages + Mariana theme + `codeToHtml` / `codeToAnsi` / `indexFiles` | Zero compiler deps |
| `@hyrious/sublime-syntax/core` | **Slim zero-dependency core** — runtime engine, HTML/ANSI renderers, themes, selector, indexer (for custom AOT bundles) | **0 external deps** |
| `@hyrious/sublime-syntax/compiler` | **AOT compiler** — YAML loader, Oniguruma transpiler, optimizer, ESM/JSON codegen | `yaml`, `oniguruma-to-es` |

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

The engine commits branch decisions at line boundaries. A later `fail` recovers locally. Keyword patterns can use ASCII word boundaries. The compiler approximates expanded Unicode word classes with `ID_Continue`, and the JS family uses `ID_Start` and `ID_Continue` for identifiers. The default bundle highlights Markdown code fences and SQL inside Ruby heredocs, JS/TS tagged templates and Go raw strings annotated with `// language=sql`. Other language injections in those strings are omitted.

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

# Compile custom language directories into a standalone ESM engine + .d.ts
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

[Unlicense](./LICENSE.txt) (Public Domain) — no attribution or license bundling required for this project's own code (runtime, compiler, theme, indexer, etc.).

> [!NOTE]
> The precompiled bundle in `src/prebuilt/engine.js` is compiled from official [`sublimehq/Packages`](https://github.com/sublimehq/Packages) syntax definitions, which are licensed under the MIT License upstream.
