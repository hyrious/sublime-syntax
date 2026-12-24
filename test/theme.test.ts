import { describe, expect, it } from "vitest";
import { compileColorScheme } from "../src/compiler/color-scheme.ts";
import { mariana } from "../src/theme/mariana.ts";
import { compileTheme } from "../src/theme/index.ts";

describe("Theme inspection", () => {
  it("resolves specificity and overrides per property", () => {
    const theme = compileTheme({
      foreground: "#fff",
      rules: [
        { selector: "string.quoted", color: "#123" },
        { selector: "string", color: "#456" },
        { selector: "string.quoted", fontStyle: "italic" },
      ],
    });
    const scopes = ["source.ts", "string.quoted.double.ts"];
    const match = theme.inspect(scopes);
    expect(match).toEqual({
      selector: "string.quoted",
      style: {
        color: "#123",
        background: undefined,
        fontStyle: "italic",
        className: undefined,
      },
      matchedIndices: [1],
    });
    expect(theme.resolve(scopes)).toBe(match?.style);
    expect(theme.resolve(["comment"])).toBeNull();
    expect(theme.inspect(["comment"])).toBeNull();
    expect(theme.inspect([])).toBeNull();
  });

  it("reports matchedIndices for descendant paths, unions, intersections, and exclusions", () => {
    const theme = compileTheme({
      rules: [
        { selector: "meta.mapping.key string", color: "#a1" },
        { selector: "comment, string.quoted.double", color: "#a2" },
        { selector: "source.js & variable.other - variable.other.constant", color: "#a3" },
      ],
    });

    expect(
      theme.inspect(["source.yaml", "meta.mapping.key.yaml", "string.unquoted.yaml"]),
    ).toMatchObject({
      selector: "meta.mapping.key string",
      matchedIndices: [1, 2],
    });

    expect(
      theme.inspect(["source.ts", "meta.block", "string.quoted.double.ts"]),
    ).toMatchObject({
      selector: "comment, string.quoted.double",
      matchedIndices: [2],
    });

    expect(
      theme.inspect(["source.js", "meta.expr", "variable.other.readwrite.js"]),
    ).toMatchObject({
      selector: "source.js & variable.other - variable.other.constant",
      matchedIndices: [0, 2],
    });

    expect(
      theme.inspect(["source.js", "meta.expr", "variable.other.constant.js"]),
    ).toBeNull();
  });

  it("supports shorthand themes and passes through already compiled themes", () => {
    const theme = compileTheme({ keyword: "#123" });
    expect(theme.inspect(["keyword.control"])).toMatchObject({
      selector: "keyword",
      style: { color: "#123" },
      matchedIndices: [0],
    });
    expect(compileTheme(theme)).toBe(theme);
  });
});

it("keeps the fence background when a TypeScript rule supplies color and italics", () => {
  const theme = compileTheme(mariana);
  const scopes = ["text.html.markdown", "markup.raw.code-fence.typescript.markdown-gfm", "source.ts"];
  expect(theme.inspect([...scopes, "support.type.ts"])).toMatchObject({
    matchedIndices: [1, 3],
    style: { color: "#6699cc", fontStyle: "italic", background: "#59667361" },
  });
  expect(theme.resolve([...scopes, "variable.other.readwrite.js"])).toEqual({ background: "#59667361" });
});

it("compiles JSONC colors while preserving comment-like text in strings", () => {
  const scheme = compileColorScheme(`{
    "name": "/* // ,] */",
    "variables": { "blue": "hsla(210, 13%, 40%, 0.7)", /* variable */ },
    "globals": { "background": "#303841" },
    "rules": [
      { "scope": "markup.raw", "background": "color(var(blue) alpha(0.38))" }, // fence
    ],
  }`);
  expect(scheme.name).toBe("/* // ,] */");
  expect(scheme.rules[0].background).toBe("#59667361");
});
