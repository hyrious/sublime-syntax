import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "vite";

await build({
  base: "./",
  build: {
    outDir: "dist-pages",
    license: { fileName: "licenses.json" },
  },
});

interface DependencyLicense {
  name: string;
  text?: string;
}

const license = readFileSync("LICENSE.md", "utf8").trimEnd();
const assets = readFileSync("site/LICENSE.md", "utf8").trimEnd();
const dependencies: DependencyLicense[] = JSON.parse(readFileSync("dist-pages/licenses.json", "utf8"));
const licenses = new Map<string, string[]>();
for (const { name, text } of dependencies) {
  if (!text?.trim()) throw new Error(`Missing license for ${name}`);
  const terms = text.trimEnd();
  if (name === "oniguruma-to-es" && license.includes(terms)) continue;
  if (!licenses.has(terms)) licenses.set(terms, []);
  licenses.get(terms)!.push(name);
}

const sections = [license, assets, "# Licenses of site dependencies"];
for (const [terms, names] of licenses) {
  sections.push("## " + names.join(", "), "```text\n" + terms + "\n```");
}
writeFileSync("dist-pages/LICENSE.md", sections.join("\n\n") + "\n");
rmSync("dist-pages/licenses.json");
