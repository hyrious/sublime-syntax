import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { getHighlighter, languages, type CompiledLanguage } from "../src/index.ts";
import { runSyntaxTest } from "../test/syntax-test-runner.ts";
import { ensurePackagesCache } from "./packages-cache.ts";

interface DiscoveredTest {
  readonly file: string;
  readonly lang: CompiledLanguage;
  readonly content: string;
}

function discoverSyntaxTests(cacheDir: string, filters: readonly string[]): DiscoveredTest[] {
  const langByPath = new Map<string, CompiledLanguage>();
  const langByBase = new Map<string, CompiledLanguage>();
  for (const lang of languages) {
    langByPath.set(lang.path, lang);
    langByBase.set(basename(lang.path), lang);
  }

  const discovered: DiscoveredTest[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.startsWith("syntax_test")) {
        const content = readFileSync(full, "utf8");
        const firstLine = content.split("\n", 1)[0] ?? "";
        const match = /SYNTAX TEST\s+"([^"]+)"/.exec(firstLine);
        if (!match) continue;
        const ref = match[1];
        const lang = langByPath.get(ref) ?? langByBase.get(ref);
        if (!lang) continue;
        const rel = relative(cacheDir, full).replace(/\\/g, "/");
        if (
          filters.length > 0 &&
          !filters.some((f) => rel.toLowerCase().includes(f) || lang.id.includes(f))
        ) {
          continue;
        }
        discovered.push({ file: rel, lang, content });
      }
    }
  };
  walk(cacheDir);
  discovered.sort((a, b) => a.file.localeCompare(b.file));
  return discovered;
}

function main(): void {
  const args = process.argv.slice(2);
  const refresh = args.includes("--refresh");
  const filters = args.filter((a) => !a.startsWith("-")).map((a) => a.toLowerCase());

  const cacheDir = ensurePackagesCache(refresh);
  const tests = discoverSyntaxTests(cacheDir, filters);

  let totalPassed = 0;
  let totalFailed = 0;
  let filesPassed = 0;
  let filesFailed = 0;
  const tStart = performance.now();

  for (const item of tests) {
    const hl = getHighlighter(item.lang.id);
    if (!hl) {
      throw new Error(`Built-in highlighter not found for language "${item.lang.id}"`);
    }
    const t0 = performance.now();
    const result = runSyntaxTest(hl, item.content);
    const ms = performance.now() - t0;
    const total = result.passed + result.failures.length;
    const pct = total > 0 ? (result.passed / total) * 100 : 100;

    totalPassed += result.passed;
    totalFailed += result.failures.length;

    if (result.failures.length === 0) {
      filesPassed++;
      console.log(
        `PASS ${pct.toFixed(1).padStart(5)}% (${String(result.passed).padStart(5)}/${String(total).padStart(5)}) [${ms.toFixed(0).padStart(4)}ms] ${item.file}`,
      );
    } else {
      filesFailed++;
      console.log(
        `FAIL ${pct.toFixed(1).padStart(5)}% (${String(result.passed).padStart(5)}/${String(total).padStart(5)}, fail=${result.failures.length}) [${ms.toFixed(0).padStart(4)}ms] ${item.file}`,
      );
      for (const f of result.failures.slice(0, 5)) {
        console.log(`  [assert L${f.assertionLine}] ${f.message}`);
      }
    }
  }

  const totalAssertions = totalPassed + totalFailed;
  const overallPct = totalAssertions > 0 ? (totalPassed / totalAssertions) * 100 : 100;
  const elapsedMs = performance.now() - tStart;

  console.log(
    `\nSummary: ${filesPassed}/${tests.length} files passed | ` +
      `${totalPassed}/${totalAssertions} assertions (${overallPct.toFixed(2)}%) in ${(elapsedMs / 1000).toFixed(2)}s`,
  );

  if (filesFailed > 0 || totalFailed > 0) {
    process.exitCode = 1;
  }
}

main();
