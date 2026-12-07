# @hyrious/sublime-syntax

JavaScript / TypeScript syntax highlighter, symbol indexer, and AOT compiler for [Sublime Text `.sublime-syntax` (v2)](https://www.sublimetext.com/docs/syntax.html) definitions — pure JS, zero WASM, zero runtime dependencies.

> [!NOTE]
> Code in this project does not reflect the real implementation in Sublime Text.

## Usage

### Highlighting (`codeToHtml` / `codeToAnsi` / `codeToTokens`)

Comes with a precompiled bundle of official `sublimehq/Packages` core languages (`typescript`, `tsx`, `javascript`, `jsx`, `go`, `python`, `json`, `html`, `css`, `xml`, `toml`, `sql`, `c`, etc.) and a built-in **Mariana** color scheme:

```ts
import { codeToAnsi, codeToHtml, codeToTokens } from "@hyrious/sublime-syntax";

const code = `function greet(name: string) {
  return "Hello, " + name;
}`;

const html = codeToHtml(code, { lang: "ts" });
const ansi = codeToAnsi(code, { lang: "ts" });
const tokens = codeToTokens(code, { lang: "ts" });
```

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
project.remove("src/util.ts");

// Single snippet
const symbols = extractSymbolsFromCode("func Build() {}", { lang: "go" });
```

### AOT Compiler & CLI

Compile any subset of `.sublime-syntax` and `.tmPreferences` files into a compact, shared-pool ESM or JSON engine that only depends on the zero-dependency `@hyrious/sublime-syntax/runtime`:

```bash
# Compile custom language directories into a prebuilt ESM engine + .d.ts
npm run compile -- path/to/Packages/Go path/to/Packages/JSON --strip-names --dts -o dist/my-engine.mjs

# Rebuild the bundled official core languages (cached under .cache/sublimehq-packages)
npm run build:packages
```

```ts
import { compileEngine, emitEngineModule } from "@hyrious/sublime-syntax/compiler";

const compiled = compileEngine({
  files: { "Packages/Go/Go.sublime-syntax": goYaml },
  preferences: { "Packages/Go/Symbol List.tmPreferences": goPrefXml },
});
const { code, dts } = emitEngineModule(compiled, { emitDts: true });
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

MIT @ [hyrious](https://github.com/hyrious)
