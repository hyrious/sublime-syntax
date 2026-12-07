import { execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build as viteBuild } from "vite";
import { compileEngine, emitEngineModule } from "../src/compiler/index.ts";
import { ensurePackagesCache, PACKAGES_CACHE_DIR } from "./packages-cache.ts";

const PACKAGEDEV_CACHE_DIR = resolve(".cache/packagedev");
const SITE_CACHE_DIR = resolve(".cache/site");

// Curated official SublimeHQ/Packages directories available in the AOT Builder.
const AOT_PACKAGES: readonly {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly requires?: readonly string[];
}[] = [
  {
    id: "JavaScript",
    label: "JavaScript / TypeScript",
    description: "JS, JSX, TS, TSX + JS RegExp",
  },
  { id: "Go", label: "Go", description: "Go syntax & symbols" },
  { id: "Python", label: "Python", description: "Python 3 syntax & symbols" },
  {
    id: "HTML",
    label: "HTML",
    description: "HTML5 (embeds CSS & JS when selected)",
  },
  { id: "CSS", label: "CSS", description: "CSS3 selectors & rules" },
  { id: "JSON", label: "JSON", description: "JSON & JSON with comments" },
  { id: "XML", label: "XML", description: "XML & Plist documents" },
  { id: "TOML", label: "TOML", description: "TOML configuration" },
  { id: "SQL", label: "SQL", description: "SQL, MySQL, PostgreSQL, T-SQL" },
  { id: "C++", label: "C", description: "C syntax & symbols" },
  {
    id: "Regular Expressions",
    label: "Regular Expressions",
    description: "Shared regex grammar",
  },
];

// Lightweight Sublime Syntax (.sublime-syntax) grammar using PackageDev's exact scopes,
// embedding official PackageDev Oniguruma RegExp and Scope Selector grammars without \1 backrefs.
const SUBLIME_SYNTAX_GRAMMAR = `%YAML 1.2
---
name: Sublime Syntax
file_extensions: [sublime-syntax]
scope: source.yaml.sublime.syntax
version: 2

contexts:
  main:
    - include: comments
    - match: '^%YAML\\b.*$'
      scope: meta.directive.yaml keyword.control.directive.yaml
    - match: '^(?:---|\\.\\.\\.)\\s*$'
      scope: punctuation.definition.document.yaml
    - match: '^(\\s*)(-)(?=\\s)'
      captures:
        2: punctuation.definition.block.sequence.item.yaml
      push: rule-line
    - include: key-rules
    - include: values

  rule-line:
    - include: key-rules
    - include: values
    - match: '$'
      pop: true

  key-rules:
    - match: '(name|version|extends)(\\s*)(:)'
      captures:
        1: storage.type.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(file_extensions|apply_prototype)(\\s*)(:)'
      captures:
        1: entity.name.tag.yaml
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(hidden|clear_scopes|meta_prepend|meta_append)(\\s*)(:)'
      captures:
        1: storage.modifier.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(first_line_match|match|escape)(\\s*)(:)(\\s*)'
      captures:
        1: keyword.other.match.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
      push: regex-value
    - match: '(scope|meta_scope|meta_content_scope|embed_scope)(\\s*)(:)(\\s*)'
      captures:
        1: storage.type.scope-name.meta.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
      push: scope-value
    - match: '(captures|escape_captures)(\\s*)(:)'
      captures:
        1: storage.type.captures.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(include)(\\s*)(:)'
      captures:
        1: keyword.operator.include.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(variables|contexts|push|set|pop|embed|with_prototype|branch|fail|meta_include_prototype)(\\s*)(:)'
      captures:
        1: keyword.control.flow.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(branch_point)(\\s*)(:)'
      captures:
        1: keyword.declaration.branch-point.sublime-syntax
        3: punctuation.separator.key-value.mapping.yaml
    - match: '(scope)(:)(?=[A-Za-z0-9_.-])'
      captures:
        1: support.type.scope-prefix.sublime-syntax
        2: punctuation.separator.key-value.yaml
    - match: '^(\\s*)([A-Za-z0-9_.-]+)(\\s*)(:)'
      captures:
        2: entity.name.class.context.sublime-syntax
        4: punctuation.separator.key-value.mapping.yaml

  comments:
    - match: '#.*$'
      scope: comment.line.number-sign.yaml

  regex-value:
    - match: "'"
      scope: punctuation.definition.string.begin.yaml
      embed: scope:source.regexp.oniguruma
      embed_scope: string.quoted.single.yaml meta.regex.sublime-syntax
      escape: "'"
      escape_captures:
        0: punctuation.definition.string.end.yaml
      pop: true
    - match: '"'
      scope: punctuation.definition.string.begin.yaml
      embed: scope:source.regexp.oniguruma
      embed_scope: string.quoted.double.yaml meta.regex.sublime-syntax
      escape: '(?<!\\\\)"'
      escape_captures:
        0: punctuation.definition.string.end.yaml
      pop: true
    - match: '[|>][+-]?\\d*'
      scope: keyword.control.flow.block-scalar.yaml
      pop: true
    - match: '$'
      pop: true
    - match: '(?=\\S)'
      embed: scope:source.regexp.oniguruma
      embed_scope: string.unquoted.yaml meta.regex.sublime-syntax
      escape: '(?=\\s*(?:#|$))'
      pop: true

  scope-value:
    - match: "'"
      scope: punctuation.definition.string.begin.yaml
      embed: scope:source.sublime.scope-selector
      embed_scope: string.quoted.single.yaml meta.scope.sublime-syntax
      escape: "'"
      escape_captures:
        0: punctuation.definition.string.end.yaml
      pop: true
    - match: '"'
      scope: punctuation.definition.string.begin.yaml
      embed: scope:source.sublime.scope-selector
      embed_scope: string.quoted.double.yaml meta.scope.sublime-syntax
      escape: '(?<!\\\\)"'
      escape_captures:
        0: punctuation.definition.string.end.yaml
      pop: true
    - match: '$'
      pop: true
    - match: '(?=\\S)'
      embed: scope:source.sublime.scope-selector
      embed_scope: meta.scope.sublime-syntax
      escape: '(?=\\s*(?:#|$))'
      pop: true

  values:
    - match: '\\{\\{[A-Za-z0-9_.-]+\\}\\}'
      scope: variable.other.placeholder.sublime-syntax
    - match: "'"
      scope: punctuation.definition.string.begin.yaml
      push:
        - meta_scope: string.quoted.single.yaml
        - match: "''"
          scope: constant.character.escape.yaml
        - match: '\\{\\{[A-Za-z0-9_.-]+\\}\\}'
          scope: variable.other.placeholder.sublime-syntax
        - match: "'"
          scope: punctuation.definition.string.end.yaml
          pop: true
    - match: '"'
      scope: punctuation.definition.string.begin.yaml
      push:
        - meta_scope: string.quoted.double.yaml
        - match: '\\\\.'
          scope: constant.character.escape.yaml
        - match: '\\{\\{[A-Za-z0-9_.-]+\\}\\}'
          scope: variable.other.placeholder.sublime-syntax
        - match: '"'
          scope: punctuation.definition.string.end.yaml
          pop: true
    - match: '\\b(?:true|false|null)\\b'
      scope: constant.language.yaml
    - match: '\\b\\d+(?:\\.\\d+)?\\b'
      scope: constant.numeric.yaml
    - match: '[\\[\\]\\{\\},]'
      scope: punctuation.separator.yaml
`;

function ensurePackageDevCache(): void {
  const probe = join(
    PACKAGEDEV_CACHE_DIR,
    "Package/TextMate Preferences/TextMate Preferences.sublime-syntax",
  );
  if (existsSync(probe)) {
    console.log(`Using cached PackageDev at ${PACKAGEDEV_CACHE_DIR}`);
    return;
  }
  mkdirSync(PACKAGEDEV_CACHE_DIR, { recursive: true });
  console.log("Fetching SublimeText/PackageDev into .cache/packagedev...");
  try {
    execSync(
      `curl -fsSL https://codeload.github.com/SublimeText/PackageDev/tar.gz/refs/heads/master | tar -xz --strip-components=1 -C "${PACKAGEDEV_CACHE_DIR}"`,
      { stdio: "inherit" },
    );
  } catch {
    rmSync(PACKAGEDEV_CACHE_DIR, { recursive: true, force: true });
    execSync(
      `git clone --depth=1 https://github.com/SublimeText/PackageDev.git "${PACKAGEDEV_CACHE_DIR}"`,
      { stdio: "inherit" },
    );
  }
}

function collectSyntaxDir(
  baseDir: string,
  dir: string,
  prefix: string,
  syntaxes: Record<string, string>,
  prefs?: Record<string, string>,
): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSyntaxDir(baseDir, full, prefix, syntaxes, prefs);
    } else if (entry.isFile()) {
      const rel = relative(baseDir, full).replace(/\\/g, "/");
      const key = `${prefix}${rel}`;
      if (entry.name.endsWith(".sublime-syntax")) {
        syntaxes[key] = readFileSync(full, "utf8");
      } else if (prefs && entry.name.endsWith(".tmPreferences")) {
        prefs[key] = readFileSync(full, "utf8");
      }
    }
  }
}

function buildEditorEngine(): void {
  const files: Record<string, string> = {};
  collectSyntaxDir(
    PACKAGES_CACHE_DIR,
    join(PACKAGES_CACHE_DIR, "XML"),
    "Packages/",
    files,
  );
  collectSyntaxDir(
    PACKAGES_CACHE_DIR,
    join(PACKAGES_CACHE_DIR, "Regular Expressions"),
    "Packages/",
    files,
  );
  collectSyntaxDir(
    join(PACKAGEDEV_CACHE_DIR, "Package"),
    join(PACKAGEDEV_CACHE_DIR, "Package"),
    "Packages/PackageDev/Package/",
    files,
  );
  files["Packages/Site/Sublime Syntax.sublime-syntax"] = SUBLIME_SYNTAX_GRAMMAR;

  const entries = [
    "Packages/Site/Sublime Syntax.sublime-syntax",
    "Packages/PackageDev/Package/TextMate Preferences/TextMate Preferences.sublime-syntax",
  ];

  const compiled = compileEngine({
    files,
    entries,
    allowVersion1AsV2: true,
    ignoreMissingScopeRefs: true,
    optimize: { flattenIncludes: "smart", stripNames: true },
  });

  const emitted = emitEngineModule(compiled, {
    format: "esm",
    runtimeImport: "../../src/core.ts",
    features: ["highlight"],
    emitDts: true,
  });

  const outPath = join(SITE_CACHE_DIR, "editor-engine.js");
  writeFileSync(outPath, emitted.code, "utf8");
  if (emitted.dts != null) {
    writeFileSync(join(SITE_CACHE_DIR, "editor-engine.d.ts"), emitted.dts, "utf8");
  }
  const gz = (gzipSync(emitted.code, { level: 9 }).length / 1024).toFixed(1);
  console.log(
    `Built editor-engine.js (${compiled.languages.map((l) => l.id).join(", ")}, ${gz} kB gzip)`,
  );
}

function buildAotPackagesJson(): void {
  const packages = AOT_PACKAGES.map((pkg) => {
    const rawFiles: Record<string, string> = {};
    const preferences: Record<string, string> = {};
    collectSyntaxDir(
      PACKAGES_CACHE_DIR,
      join(PACKAGES_CACHE_DIR, pkg.id),
      "Packages/",
      rawFiles,
      preferences,
    );

    // Filter out cross-package Embeddings/ wrappers and any syntax that cannot compile standalone
    // so every package in the AOT Builder can be freely combined in any subset.
    const candidateFiles: Record<string, string> = {};
    for (const [path, src] of Object.entries(rawFiles)) {
      if (path.includes("/Embeddings/")) continue;
      candidateFiles[path] = src;
    }

    const files: Record<string, string> = {};
    for (const [path, src] of Object.entries(candidateFiles)) {
      try {
        compileEngine({
          files: candidateFiles,
          entries: [path],
          allowVersion1AsV2: true,
          ignoreMissingScopeRefs: true,
          optimize: false,
        });
        files[path] = src;
      } catch {
        // Skip cross-package wrappers (e.g. Go/CSS (Go).sublime-syntax) or unsupported patterns.
      }
    }

    return {
      id: pkg.id,
      label: pkg.label,
      description: pkg.description,
      requires: pkg.requires ?? [],
      files,
      preferences,
    };
  });

  const json = JSON.stringify({ packages });
  const outPath = join(SITE_CACHE_DIR, "aot-packages.json");
  writeFileSync(outPath, json, "utf8");
  const rawKb = (Buffer.byteLength(json, "utf8") / 1024).toFixed(1);
  const gzKb = (gzipSync(json, { level: 9 }).length / 1024).toFixed(1);
  console.log(
    `Built aot-packages.json (${packages.length} packages, ${rawKb} kB raw / ${gzKb} kB gzip)`,
  );
}

async function buildCoreRuntimeTemplate(): Promise<void> {
  const tmpOut = join(SITE_CACHE_DIR, "_core-tmp");
  rmSync(tmpOut, { recursive: true, force: true });

  await viteBuild({
    configFile: false,
    logLevel: "silent",
    build: {
      outDir: tmpOut,
      emptyOutDir: true,
      minify: true,
      lib: {
        entry: resolve("src/core.ts"),
        name: "__sublimeCore",
        formats: ["iife"],
        fileName: () => "core.iife.js",
      },
    },
  });

  const bundle = readFileSync(join(tmpOut, "core.iife.js"), "utf8").trim();
  rmSync(tmpOut, { recursive: true, force: true });

  const outPath = join(SITE_CACHE_DIR, "core-runtime.txt");
  writeFileSync(outPath, bundle, "utf8");
  const rawKb = (Buffer.byteLength(bundle, "utf8") / 1024).toFixed(1);
  const gzKb = (gzipSync(bundle, { level: 9 }).length / 1024).toFixed(1);
  console.log(`Built core-runtime.txt (${rawKb} kB raw / ${gzKb} kB gzip)`);
}

async function main(): Promise<void> {
  mkdirSync(SITE_CACHE_DIR, { recursive: true });
  ensurePackagesCache(false);
  ensurePackageDevCache();
  buildEditorEngine();
  buildAotPackagesJson();
  await buildCoreRuntimeTemplate();
}

await main();
