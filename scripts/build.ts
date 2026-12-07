import { execSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";

const DIST = resolve("dist");

// 1. Clean dist/
rmSync(DIST, { recursive: true, force: true });

// 2. Compile TypeScript sources (src/ -> dist/) with declarations and .ts -> .js import rewriting.
execSync("npx tsc -p tsconfig.build.json", { stdio: "inherit" });

// 3. Copy prebuilt engine into dist/prebuilt/ with rewritten runtime import extension.
const prebuiltSrcJs = resolve("src/prebuilt/engine.js");
const prebuiltSrcDts = resolve("src/prebuilt/engine.d.ts");
if (!existsSync(prebuiltSrcJs)) {
  throw new Error("Missing src/prebuilt/engine.js — run `npm run build:packages` first.");
}
const prebuiltDistDir = resolve(DIST, "prebuilt");
mkdirSync(prebuiltDistDir, { recursive: true });

const rewriteTsExt = (code: string) =>
  code.replace(/(["'])\.\.\/runtime\/index\.ts\1/g, '$1../runtime/index.js$1');

writeFileSync(
  resolve(prebuiltDistDir, "engine.js"),
  rewriteTsExt(readFileSync(prebuiltSrcJs, "utf8")),
  "utf8",
);
if (existsSync(prebuiltSrcDts)) {
  writeFileSync(
    resolve(prebuiltDistDir, "engine.d.ts"),
    rewriteTsExt(readFileSync(prebuiltSrcDts, "utf8")),
    "utf8",
  );
}

// 4. Emit CLI (bin/cli.ts -> dist/cli.js) as plain executable ESM JS.
const cliSrc = readFileSync(resolve("bin/cli.ts"), "utf8");
const cliJs = stripTypeScriptTypes(cliSrc, { mode: "strip" }).replace(
  /(from\s+["'])\.\.\/src\/([^"']+)\.ts(["'])/g,
  "$1./$2.js$3",
);
const cliOut = resolve(DIST, "cli.js");
writeFileSync(cliOut, cliJs, "utf8");
chmodSync(cliOut, 0o755);

console.log("Built dist/ successfully.");
