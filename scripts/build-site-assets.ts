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
  { id: "Ruby", label: "Ruby", description: "Ruby syntax, heredocs & symbols" },
  { id: "ShellScript", label: "ShellScript", description: "Bash and Zsh" },
  {
    id: "HTML",
    label: "HTML",
    description: "HTML5 (embeds CSS & JS when selected)",
  },
  { id: "CSS", label: "CSS", description: "CSS3 selectors & rules" },
  { id: "JSON", label: "JSON", description: "JSON & JSON with comments" },
  { id: "XML", label: "XML", description: "XML and DTD" },
  { id: "TOML", label: "TOML", description: "TOML configuration" },
  { id: "SQL", label: "SQL", description: "SQL, MySQL, PostgreSQL, T-SQL, CQL" },
  { id: "C++", label: "C / C++", description: "C and C++ syntax & symbols" },
  {
    id: "Regular Expressions",
    label: "Regular Expressions",
    description: "Shared regex grammar",
  },
];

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
    join(PACKAGES_CACHE_DIR, "YAML"),
    "Packages/",
    files,
  );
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

  const entries = [
    "Packages/PackageDev/Package/Sublime Text Syntax Definition/Sublime Text Syntax Definition.sublime-syntax",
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

  const notices = readFileSync("LICENSE.md", "utf8");
  const runtime = readFileSync(join(tmpOut, "core.iife.js"), "utf8").trim();
  const bundle = `/*!\n${notices}*/\n${runtime}`;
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
