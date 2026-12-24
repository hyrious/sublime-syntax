import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { CompiledEngine } from "../src/ir.ts";
import { compileEngine, emitEngineModule } from "../src/compiler/index.ts";
import { ensurePackagesCache, PACKAGES_CACHE_DIR } from "./packages-cache.ts";

const CACHE_DIR = PACKAGES_CACHE_DIR;
const OUT_FILE = resolve("src/prebuilt/engine.js");
const OUT_DTS = resolve("src/prebuilt/engine.d.ts");

// Curated core official SublimeHQ/Packages directories to bundle into the default engine.
const CORE_PACKAGES = [
  "JSON",
  "XML",
  "TOML",
  "CSS",
  "HTML",
  "JavaScript",
  "Go",
  "Python",
  "Ruby",
  "ShellScript",
  "SQL",
  "Markdown",
  "C++",
  "Regular Expressions",
];

// Sublime Text's built-in Default/Symbol List rules (shipped inside Sublime Text itself,
// not in sublimehq/Packages on GitHub) so functions, classes, types, and headings index
// cleanly across all languages out of the box.
const DEFAULT_SYMBOL_RULES = [
  { selector: "entity.name.function - comment - string", kind: "function" },
  { selector: "entity.name.class - comment - string", kind: "class" },
  { selector: "entity.name.struct, entity.name.enum, entity.name.interface, entity.name.trait, entity.name.type", kind: "type" },
  { selector: "entity.name.section", kind: "section" },
];

function collectPackageDir(
  pkgName: string,
  syntaxFiles: Record<string, string>,
  prefFiles: Record<string, string>,
  includeSyntaxes = true,
): void {
  const pkgDir = join(CACHE_DIR, pkgName);
  if (!existsSync(pkgDir)) return;

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(CACHE_DIR, full).replace(/\\/g, "/");
        const key = `Packages/${rel}`;
        if (includeSyntaxes && entry.name.endsWith(".sublime-syntax")) {
          if (/^Go\/(Markdown|YAML) \(Go\)\.sublime-syntax$/.test(rel)) continue;
          if (rel.startsWith("Markdown/") && entry.name != "Markdown.sublime-syntax") continue;
          let source = readFileSync(full, "utf8");
          if (rel == "JavaScript/JavaScript (Plain).sublime-syntax") {
            source = source
              .replace(/^  identifier_start: .*$/m, String.raw`  identifier_start: '(?:[_$\p{ID_Start}]|{{identifier_escape}})'`)
              .replace(/^  identifier_part: .*$/m, String.raw`  identifier_part: '(?:[$\p{ID_Continue}\x{200C}\x{200D}]|{{identifier_escape}})'`);
          } else if (/^JavaScript\/(JavaScript|TypeScript|JSX|TSX)\.sublime-syntax$/.test(rel)) {
            source = source.replace(/^    - include: literal-string-template-(css|html|js|json)\r?\n/gm, "");
          } else if (rel == "Markdown/Markdown.sublime-syntax") {
            // Keep escape sequences disjoint from plain text in repeated lookaheads.
            // Detect tables by unescaped pipes, leaving inline markup to cell parsing.
            source = source
              .replaceAll(String.raw`[^\[\]`, String.raw`[^\\\[\]`)
              .replaceAll("{{table_cell_token}}", String.raw`(?:\\.|[^\\|])`)
              // The local capture of </ would shadow the opening tag backreference.
              .replace(String.raw`(</)(\1)(>)`, "(</)((?i:pre|textarea))(>)")
              .replace(/(scope:source\.shell\.(?:bash|zsh))\.embedded\.markdown/g, "$1");
          } else if (rel == "Go/Go.sublime-syntax") {
            source = source.replace(/^    - match: \(\?i\)(?!sql\\b).*\n      scope: .*\n      set: scope:source\.go\.embedded-backtick-string\..*\n/gm, "");
          } else if (rel == "Ruby/Ruby.sublime-syntax") {
            source = source.replace(/^    - include: heredoc-(css|js|html|shell)\r?\n/gm, "");
          }
          syntaxFiles[key] = source;
        } else if (entry.name.endsWith(".tmPreferences")) {
          prefFiles[key] = readFileSync(full, "utf8");
        }
      }
    }
  };
  walk(pkgDir);
}

// Mark the contexts entered by optional injections before stripping debug names.
// Filtering their entry rules lets the original host grammar handle the fallback.
function optionalContexts(engine: CompiledEngine): Record<number, string> {
  const languages = new Map(engine.languages.map((lang) => [lang.syntaxId, lang.id]));
  const result: Record<number, string> = {};
  for (const ctx of engine.contexts) {
    const name = ctx.name?.split("#")[1] ?? "";
    if (
      name.startsWith("heredoc-sql-") ||
      name == "literal-string-template-sql-body" ||
      name == "match-comment-magic-language-injection-language-id"
    ) {
      result[ctx.id] = "sql";
    } else if (name.startsWith("fenced-code-block-") && name.endsWith("-content")) {
      for (const pattern of ctx.patterns) {
        if (pattern.kind != "match" || pattern.action?.kind != "embed") continue;
        const lang = languages.get(engine.contexts[pattern.action.target].syntaxId);
        if (lang) result[ctx.id] = lang;
      }
    }
  }
  return result;
}

function main(): void {
  const refresh = process.argv.includes("--refresh");
  ensurePackagesCache(refresh);

  const syntaxFiles: Record<string, string> = {};
  const prefFiles: Record<string, string> = {};

  for (const pkg of CORE_PACKAGES) {
    collectPackageDir(pkg, syntaxFiles, prefFiles, true);
  }

  console.log(
    `Loaded ${Object.keys(syntaxFiles).length} .sublime-syntax files and ${Object.keys(prefFiles).length} .tmPreferences files`,
  );

  // Filter out any individual syntax that fails Oniguruma transpilation (e.g. exotic v1 patterns),
  // reporting them clearly so the core bundle builds reliably.
  const validFiles: Record<string, string> = {};
  const skipped: string[] = [];

  // First try compiling all together for maximum speed.
  let engine;
  const tCompile = performance.now();
  try {
    engine = compileEngine({
      files: syntaxFiles,
      preferences: prefFiles,
      symbolRules: DEFAULT_SYMBOL_RULES,
      allowVersion1AsV2: true,
      ignoreMissingScopeRefs: true,
      optimize: {
        flattenIncludes: "smart",
      },
    });
  } catch (firstErr) {
    console.warn(
      "Full batch had a syntax error, probing individual syntaxes to skip incompatible ones:\n ",
      firstErr instanceof Error ? firstErr.message.split("\n")[0] : firstErr,
    );
    for (const [path, src] of Object.entries(syntaxFiles)) {
      try {
        compileEngine({
          files: syntaxFiles,
          entries: [path],
          allowVersion1AsV2: true,
          ignoreMissingScopeRefs: true,
          optimize: false,
        });
        validFiles[path] = src;
      } catch (err) {
        skipped.push(`${path}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
      }
    }
    engine = compileEngine({
      files: validFiles,
      preferences: prefFiles,
      symbolRules: DEFAULT_SYMBOL_RULES,
      allowVersion1AsV2: true,
      ignoreMissingScopeRefs: true,
      optimize: {
        flattenIncludes: "smart",
      },
    });
  }
  const compileMs = performance.now() - tCompile;

  if (skipped.length > 0) {
    console.warn(`Skipped ${skipped.length} incompatible syntax(es):`);
    for (const s of skipped) console.warn(`  - ${s}`);
  }

  const optional = optionalContexts(engine);
  const contexts = engine.contexts.map((ctx) => ({ ...ctx, name: undefined }));
  const emitted = emitEngineModule({ ...engine, contexts }, {
    optionalContexts: optional,
    format: "esm",
    runtimeImport: "../core.ts",
    features: ["highlight", "index"],
    emitDts: true,
  });

  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, emitted.code, "utf8");
  if (emitted.dts != null) {
    writeFileSync(OUT_DTS, emitted.dts, "utf8");
  }

  const rawKb = (Buffer.byteLength(emitted.code, "utf8") / 1024).toFixed(1);
  const gzKb = (gzipSync(emitted.code, { level: 9 }).length / 1024).toFixed(1);

  console.log(
    `\nBuilt precompiled core engine in ${compileMs.toFixed(0)}ms -> src/prebuilt/engine.js\n` +
      `  languages (${engine.languages.length}): ${engine.languages.map((l) => l.id).join(", ")}\n` +
      `  scopes=${engine.scopes.length}, contexts=${engine.contexts.length}, regexes=${engine.regexes.length}, symbolRules=${engine.symbolRules?.length ?? 0}\n` +
      `  size: ${rawKb} kB raw / ${gzKb} kB gzip`,
  );
}

main();
