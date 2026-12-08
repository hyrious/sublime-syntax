import { describe, expect, it } from "vitest";
import { compileTheme } from "../src/theme/index.ts";

describe("Theme inspection", () => {
  it("reports the same winning rule as rendering, including specificity, overrides, and matchedIndices", () => {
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
        color: undefined,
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
