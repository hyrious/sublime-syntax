#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  emitEngineModule,
  type EngineFeature,
} from "../src/compiler/codegen.ts";
import { compileEngine } from "../src/compiler/linker.ts";
import { selectLanguages } from "../src/compiler/subset.ts";
import { data } from "../src/prebuilt/engine.js";

const HELP = `Usage:
  sublime-syntax bundle <languages...> -o <output> [options]
  sublime-syntax compile <inputs...> -o <output> [options]

Inputs:
  bundle selects built-in languages by id, name or extension (e.g. ts go json).
  compile reads one or more .sublime-syntax files, .tmPreferences files, or directories
  (directories are scanned recursively for .sublime-syntax and .tmPreferences).

Options:
  -o, --out <file>         Output file path (.js, .mjs, or .json)
  --format <esm|json>      Output format (default: inferred from -o extension)
  --runtime <specifier>    Core runtime import specifier for ESM (default: @hyrious/sublime-syntax/core)
  --features <list>        Comma-separated features: highlight,index (default: highlight,index)
  --dts                    Also emit a .d.ts declaration file alongside ESM output
  --pretty                 Pretty-print generated output
  -h, --help               Show this help message

Compilation from source only:
  --entry <path>           Explicit entry syntax path (repeatable; defaults to all non-hidden syntaxes)
  --include-hidden         Include hidden syntaxes as entries when --entry is omitted
  --allow-v1               Accept version: 1 syntaxes with v2 semantics
  --flatten <mode>         Include flattening mode: smart | all | none (default: smart)
  --no-optimize            Disable compile-time optimization pass
  --strip-names            Strip context debug names to reduce output size
  --target <es>            Regex transpilation target: ES2025 | ES2024 | ES2018 (default: ES2024)
`;

function collectFiles(
  inputs: readonly string[],
  syntaxFiles: Record<string, string>,
  prefFiles: Record<string, string>,
): void {
  const visitDir = (rootDir: string, dir: string, prefix: string) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name == "node_modules" || entry.name == ".git") continue;
        visitDir(rootDir, full, prefix);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, "/");
        const key = prefix ? `${prefix}/${rel}` : rel;
        if (entry.name.endsWith(".sublime-syntax")) {
          syntaxFiles[key] = readFileSync(full, "utf8");
        } else if (entry.name.endsWith(".tmPreferences")) {
          prefFiles[key] = readFileSync(full, "utf8");
        }
      }
    }
  };

  for (const rawInput of inputs) {
    const abs = resolve(rawInput);
    const st = statSync(abs);
    if (st.isDirectory()) {
      const dirName = basename(abs);
      // Preserve Sublime's canonical `Packages/...` virtual root when pointing at a Packages dir
      // or a language package dir inside `Packages/`.
      const parentName = basename(dirname(abs));
      const prefix =
        dirName == "Packages"
          ? "Packages"
          : parentName == "Packages"
            ? `Packages/${dirName}`
            : dirName;
      visitDir(abs, abs, prefix);
    } else if (st.isFile()) {
      const normalized = rawInput.replace(/\\/g, "/").replace(/^\.\//, "");
      if (abs.endsWith(".sublime-syntax")) {
        syntaxFiles[normalized] = readFileSync(abs, "utf8");
      } else if (abs.endsWith(".tmPreferences")) {
        prefFiles[normalized] = readFileSync(abs, "utf8");
      } else {
        throw new Error(`Unsupported input file "${rawInput}" (expected .sublime-syntax or .tmPreferences)`);
      }
    }
  }
}

export function runCli(argv: readonly string[]): void {
  const bundle = argv[0] == "bundle";
  const args = bundle || argv[0] == "compile" ? argv.slice(1) : argv;
  const parsed = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      format: { type: "string" },
      runtime: { type: "string" },
      features: { type: "string" },
      dts: { type: "boolean", default: false },
      entry: { type: "string", multiple: true },
      "include-hidden": { type: "boolean", default: false },
      "allow-v1": { type: "boolean", default: false },
      flatten: { type: "string" },
      "no-optimize": { type: "boolean", default: false },
      "strip-names": { type: "boolean", default: false },
      pretty: { type: "boolean", default: false },
      target: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (parsed.values.help || parsed.positionals.length == 0) {
    console.log(HELP);
    if (!parsed.values.help) {
      process.exitCode = 1;
    }
    return;
  }

  const outPath = parsed.values.out;
  if (!outPath) {
    throw new Error("Missing required option: -o, --out <file>");
  }

  const inferredFormat = extname(outPath).toLowerCase() == ".json" ? "json" : "esm";
  const format = (parsed.values.format ?? inferredFormat) as "esm" | "json";
  if (format != "esm" && format != "json") {
    throw new Error(`Invalid --format "${format}" (expected "esm" or "json")`);
  }

  const features = (
    parsed.values.features
      ? parsed.values.features.split(",").map((s) => s.trim()).filter(Boolean)
      : ["highlight", "index"]
  ) as EngineFeature[];

  const t0 = performance.now();
  let engine;
  if (bundle) {
    if (parsed.values.entry || parsed.values["include-hidden"] || parsed.values["allow-v1"] ||
        parsed.values.flatten || parsed.values["no-optimize"] || parsed.values["strip-names"] || parsed.values.target) {
      throw new Error("Source compilation options cannot be used with bundle");
    }
    engine = selectLanguages(data, parsed.positionals);
  } else {
    const syntaxFiles: Record<string, string> = {};
    const prefFiles: Record<string, string> = {};
    collectFiles(parsed.positionals, syntaxFiles, prefFiles);

    if (Object.keys(syntaxFiles).length == 0) {
      throw new Error("No .sublime-syntax files found in the specified inputs");
    }

    const flattenMode = (parsed.values.flatten ?? "smart") as "smart" | "all" | "none";
    if (flattenMode != "smart" && flattenMode != "all" && flattenMode != "none") {
      throw new Error(`Invalid --flatten "${flattenMode}" (expected "smart", "all", or "none")`);
    }

    const target = (parsed.values.target ?? "ES2024") as "ES2025" | "ES2024" | "ES2018";

    engine = compileEngine({
      files: syntaxFiles,
      entries: parsed.values.entry,
      includeHidden: parsed.values["include-hidden"],
      preferences: Object.keys(prefFiles).length > 0 ? prefFiles : undefined,
      allowVersion1AsV2: parsed.values["allow-v1"],
      target,
      optimize: parsed.values["no-optimize"]
        ? false
        : {
            flattenIncludes: flattenMode,
            stripNames: parsed.values["strip-names"],
          },
    });
  }

  const emitted = emitEngineModule(engine, {
    format,
    runtimeImport: parsed.values.runtime,
    features,
    emitDts: parsed.values.dts,
    pretty: parsed.values.pretty,
  });

  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, emitted.code, "utf8");

  let dtsOut: string | undefined;
  if (emitted.dts != null) {
    dtsOut = absOut.replace(/\.(m?js|ts)$/i, "") + ".d.ts";
    writeFileSync(dtsOut, emitted.dts, "utf8");
  }

  const elapsed = (performance.now() - t0).toFixed(1);
  const sizeKb = (Buffer.byteLength(emitted.code, "utf8") / 1024).toFixed(1);
  console.log(
    `Compiled ${engine.languages.length} language(s) in ${elapsed}ms -> ${outPath} (${sizeKb} kB)\n` +
      `  scopes=${engine.scopes.length}, contexts=${engine.contexts.length}, regexes=${engine.regexes.length}, symbolRules=${engine.symbolRules?.length ?? 0}` +
      (dtsOut ? `\n  types -> ${dtsOut}` : ""),
  );
}

if (import.meta.main) {
  try {
    runCli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
