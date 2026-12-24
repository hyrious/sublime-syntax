import { describe, expect, it } from "vitest";
import { RegexPool } from "../src/compiler/regex.ts";
import { RegexRunner } from "../src/runtime/regex.ts";

describe("regex search cache", () => {
  it("rejects lookaheads between surrogates and searches forward", () => {
    const runner = new RegexRunner([/(?![^\p{space}])/gv, /(?=\P{space})/gv]);
    runner.beginLine();
    expect(runner.search(0, "😀 x", 0, true, undefined)?.start).toBe(2);
    expect(runner.search(1, "😀 x", 1, true, undefined)?.start).toBe(3);
  });

  it("keeps empty-match modes independent in both search orders", () => {
    for (const modes of [[true, false], [false, true]]) {
      const runner = new RegexRunner([/(?=a)|b/dgv]);
      runner.beginLine();
      for (const skipEmpty of modes) {
        const match = runner.search(0, "ab", 0, true, undefined, skipEmpty)!;
        expect([match.start, match.end]).toEqual(skipEmpty ? [1, 2] : [0, 0]);
      }
    }
    const runner = new RegexRunner([/(?=a)/dgv]);
    runner.beginLine();
    expect(runner.search(0, "a", 0, true, undefined, true)).toBeNull();
    expect(runner.search(0, "a", 0, true, undefined, false)?.start).toBe(0);
  });

  it("searches again when rewinding before a cached success or failure", () => {
    const runner = new RegexRunner([/a/dgv]);
    runner.beginLine();
    for (const [cursor, expected] of [[1, 2], [0, 0], [3, null], [0, 0]] as const) {
      expect(runner.search(0, "aba", cursor, true, undefined)?.start ?? null).toBe(expected);
    }
  });

  it("does not mix full text, embedded slices, and subsequent lines", () => {
    const runner = new RegexRunner([/a$/dgv]);
    runner.beginLine();
    expect(runner.search(0, "ab", 0, true, undefined)).toBeNull();
    expect(runner.search(0, "a", 0, false, undefined)?.start).toBe(0);
    expect(runner.search(0, "ab", 0, true, undefined)).toBeNull();
    runner.beginLine();
    expect(runner.search(0, "ba", 0, true, undefined)?.start).toBe(1);
  });

  it.each(["\\Gfoo", "(?:\\Gfoo|bar)"])("respects the search origin of %s", (pattern) => {
    const pool = new RegexPool();
    pool.compile(pattern, "cache test");
    const runner = new RegexRunner(pool.regexes);
    runner.beginLine();
    // clip_search can find 'bar' at 4 from 0, but must find 'foo' at 1 from 1.
    expect(runner.search(0, "xfoobar", 0, true, undefined)?.start ?? null).toBe(pattern == "\\Gfoo" ? null : 4);
    expect(runner.search(0, "xfoobar", 1, true, undefined)?.start).toBe(1);
  });

  it("uses the current parent captures for dynamic backreferences", () => {
    const pool = new RegexPool();
    pool.compile("\\1", "cache test");
    const runner = new RegexRunner(pool.regexes);
    runner.beginLine();
    expect(runner.search(0, "ab", 0, true, [undefined, "a"])?.start).toBe(0);
    expect(runner.search(0, "ab", 0, true, [undefined, "b"])?.start).toBe(1);
  });
});
