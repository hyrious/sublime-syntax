import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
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
          syntaxFiles[key] = readFileSync(full, "utf8");
        } else if (entry.name.endsWith(".tmPreferences")) {
          prefFiles[key] = readFileSync(full, "utf8");
        }
      }
    }
  };
  walk(pkgDir);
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
        stripNames: true,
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
        stripNames: true,
      },
    });
  }
  const compileMs = performance.now() - tCompile;

  if (skipped.length > 0) {
    console.warn(`Skipped ${skipped.length} incompatible syntax(es):`);
    for (const s of skipped) console.warn(`  - ${s}`);
  }

  const emitted = emitEngineModule(engine, {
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
