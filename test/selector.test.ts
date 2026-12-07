import { describe, expect, it } from "vitest";
import { parseSelector } from "../src/core.ts";

describe("Scope Selector", () => {
  it("matches exact and dot-prefix atoms without partial segment collisions", () => {
    const sel = parseSelector("entity.name");
    expect(sel.matches(["source.go", "entity.name"])).toBe(true);
    expect(sel.matches(["source.go", "entity.name.function.go"])).toBe(true);
    expect(sel.matches(["source.go", "entity.namespace"])).toBe(false);
    expect(sel.matches(["source.go", "storage.type"])).toBe(false);
  });

  it("matches descendant paths in stack order", () => {
    const sel = parseSelector("source.go meta.function entity.name.function");
    expect(
      sel.matches(["source.go", "meta.function.go", "entity.name.function.go"]),
    ).toBe(true);
    expect(
      sel.matches(["source.go", "meta.block", "meta.function.go", "entity.name.function"]),
    ).toBe(true);
    // Wrong order
    expect(
      sel.matches(["meta.function.go", "source.go", "entity.name.function"]),
    ).toBe(false);
  });

  it("supports union (,), exclusion (-), intersection (&), and grouping", () => {
    const union = parseSelector("entity.name.function, entity.name.type");
    expect(union.matches(["source.go", "entity.name.function.go"])).toBe(true);
    expect(union.matches(["source.go", "entity.name.type.struct.go"])).toBe(true);
    expect(union.matches(["source.go", "comment.line"])).toBe(false);

    const excluded = parseSelector("entity.name - entity.name.inherited-class");
    expect(excluded.matches(["source.ts", "entity.name.class"])).toBe(true);
    expect(excluded.matches(["source.ts", "entity.name.inherited-class"])).toBe(false);

    const grouped = parseSelector("source.go & (entity.name.function | entity.name.type) - comment");
    expect(grouped.matches(["source.go", "entity.name.function"])).toBe(true);
    expect(grouped.matches(["source.go", "comment.line", "entity.name.function"])).toBe(false);
    expect(grouped.matches(["source.js", "entity.name.function"])).toBe(false);
  });

  it("scores deeper and more specific selectors higher", () => {
    const stack = ["source.go", "meta.function.go", "entity.name.function.go"];
    const generic = parseSelector("entity.name");
    const specific = parseSelector("entity.name.function");
    const withParent = parseSelector("source.go entity.name.function");

    expect(specific.score(stack)).toBeGreaterThan(generic.score(stack));
    expect(withParent.score(stack)).toBeGreaterThan(specific.score(stack));

    // A deeper match with fewer segments must still beat a shallower multi-segment match
    const jsonKeyStack = ["source.json", "meta.mapping.json", "meta.mapping.key.json", "string.quoted.double.json"];
    const shallowKey = parseSelector("meta.mapping.key");
    const deepKeyString = parseSelector("meta.mapping.key string");
    expect(deepKeyString.score(jsonKeyStack)).toBeGreaterThan(shallowKey.score(jsonKeyStack));
    expect(parseSelector("string").score(jsonKeyStack)).toBeGreaterThan(shallowKey.score(jsonKeyStack));

    // Very deep stacks (250+ scopes) must neither overflow to Infinity nor underflow to 0
    const deepStack = [...Array.from({ length: 250 }, () => "meta.block"), "string.quoted.double"];
    const rootScore = parseSelector("meta.block").score(deepStack);
    const leafScore = parseSelector("string").score(deepStack);
    expect(Number.isFinite(leafScore)).toBe(true);
    expect(rootScore).toBeGreaterThan(0);
    expect(leafScore).toBeGreaterThan(rootScore);
  });
});
