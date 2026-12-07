import { codeToHtml } from "../src/prebuilt/index.ts";

const tsCode = `export async function fetchUser(id: number) {
  const res = await fetch(\`/api/users/\${id}\`);
  return res.json();
}`;

const pyCode = `def fib(n: int) -> int:
    # Base case
    return n if n <= 1 else fib(n - 1) + fib(n - 2)`;

// 1. Default Mariana inline-style HTML (Shiki-compatible <pre><code> output)
const marianaHtml = codeToHtml(tsCode, { lang: "ts" });

console.log("=== 1. codeToHtml (Mariana default, inline styles) ===\n");
console.log(marianaHtml.replace(/<span class="line">/g, '\n  <span class="line">'));

// 2. Simplified `selector -> CSS class` mapping (no inline styles)
const classHtml = codeToHtml(pyCode, {
  lang: "python",
  inlineStyle: false,
  preClass: "code-block",
  theme: {
    "comment": "tok-comment",
    "keyword, storage.type": "tok-keyword",
    "entity.name.function": "tok-fn",
    "variable.parameter": "tok-param",
    "constant.numeric": "tok-num",
    "support.type": "tok-type",
  },
});

console.log("\n=== 2. codeToHtml (Custom selector -> CSS class, no inline styles) ===\n");
console.log(classHtml.replace(/<span class="line">/g, '\n  <span class="line">'));
