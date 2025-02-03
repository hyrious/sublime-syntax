import { describe, expect, it } from "vitest";
import { compileSyntax, createHighlighter } from "../src";

function highlightText(
  files: Record<string, string>,
  entry: string,
  code: string,
) {
  const ir = compileSyntax({ entry, files });
  const hl = createHighlighter(ir);
  let state = hl.createState();
  const lines = code.split("\n");
  return lines.map((line, i) => {
    const withNl = i < lines.length - 1 ? line + "\n" : line;
    const { tokens, endState } = hl.tokenizeLine(withNl, state);
    state = endState;
    return tokens.map((t) => ({
      text: withNl.slice(t.start, t.end),
      scopes: t.scopes.map((id) => ir.scopes[id]),
    }));
  });
}

describe("compiler & runtime core v2 semantics", () => {
  it("expands recursive variables and detects circular variables", () => {
    const syntax = `
%YAML 1.2
---
name: VarTest
scope: source.vartest
version: 2
variables:
  digit: '[0-9]'
  number: '{{digit}}+'
contexts:
  main:
    - match: '{{number}}'
      scope: constant.numeric
`;
    const [tokens] = highlightText(
      { "Packages/VarTest/VarTest.sublime-syntax": syntax },
      "Packages/VarTest/VarTest.sublime-syntax",
      "abc 12345 xyz",
    );
    expect(tokens).toEqual([
      { text: "abc ", scopes: ["source.vartest"] },
      { text: "12345", scopes: ["source.vartest", "constant.numeric"] },
      { text: " xyz", scopes: ["source.vartest"] },
    ]);

    const cyclic = `
%YAML 1.2
---
scope: source.cyc
version: 2
variables:
  a: '{{b}}'
  b: '{{a}}'
contexts:
  main:
    - match: '{{a}}'
`;
    expect(() =>
      compileSyntax({
        entry: "Packages/Cyc/Cyc.sublime-syntax",
        files: { "Packages/Cyc/Cyc.sublime-syntax": cyclic },
      }),
    ).toThrow(/Circular variable reference/);
  });

  it("enforces v2 meta_scope and meta_content_scope on push, pop, and set", () => {
    const syntax = `
%YAML 1.2
---
scope: source.meta
version: 2
contexts:
  main:
    - match: '\\('
      scope: punctuation.open
      push: inside
  inside:
    - meta_scope: meta.parens
    - meta_content_scope: meta.parens.content
    - match: '->'
      scope: punctuation.arrow
      set: after-arrow
    - match: '\\)'
      scope: punctuation.close
      pop: true
  after-arrow:
    - meta_scope: meta.arrow
    - meta_content_scope: meta.arrow.content
    - match: '\\)'
      scope: punctuation.close
      pop: true
`;
    const [tokens] = highlightText(
      { "Packages/Meta/Meta.sublime-syntax": syntax },
      "Packages/Meta/Meta.sublime-syntax",
      "(a->b)",
    );

    expect(tokens).toEqual([
      // '(' gets new meta_scope (meta.parens), NOT meta_content_scope
      { text: "(", scopes: ["source.meta", "meta.parens", "punctuation.open"] },
      // 'a' gets both meta_scope and meta_content_scope
      { text: "a", scopes: ["source.meta", "meta.parens", "meta.parens.content"] },
      // '->' on set: gets BOTH old meta_scope and new meta_scope, NEITHER meta_content_scope
      {
        text: "->",
        scopes: ["source.meta", "meta.parens", "meta.arrow", "punctuation.arrow"],
      },
      // 'b' gets new meta_scope and new meta_content_scope
      { text: "b", scopes: ["source.meta", "meta.arrow", "meta.arrow.content"] },
      // ')' on pop: gets leaving meta_scope, NOT meta_content_scope
      { text: ")", scopes: ["source.meta", "meta.arrow", "punctuation.close"] },
    ]);
  });

  it("supports clear_scopes and restores on pop", () => {
    const syntax = `
%YAML 1.2
---
scope: source.outer
version: 2
contexts:
  main:
    - match: '\\['
      push: cleared
  cleared:
    - clear_scopes: 1
    - meta_scope: meta.fresh
    - match: '\\]'
      pop: true
`;
    const [tokens] = highlightText(
      { "Packages/Clear/Clear.sublime-syntax": syntax },
      "Packages/Clear/Clear.sublime-syntax",
      "a[b]c",
    );
    expect(tokens).toEqual([
      { text: "a", scopes: ["source.outer"] },
      { text: "[b]", scopes: ["meta.fresh"] },
      { text: "c", scopes: ["source.outer"] },
    ]);
  });

  it("supports extends with meta_prepend and meta_append", () => {
    const base = `
%YAML 1.2
---
scope: source.base
version: 2
variables:
  kw: 'foo'
contexts:
  main:
    - match: '\\b{{kw}}\\b'
      scope: keyword.base
`;
    const child = `
%YAML 1.2
---
scope: source.child
version: 2
extends: Packages/Base/Base.sublime-syntax
variables:
  kw: 'bar'
contexts:
  main:
    - meta_prepend: true
    - match: '\\bbaz\\b'
      scope: keyword.child
`;
    const [tokens] = highlightText(
      {
        "Packages/Base/Base.sublime-syntax": base,
        "Packages/Child/Child.sublime-syntax": child,
      },
      "Packages/Child/Child.sublime-syntax",
      "bar baz foo",
    );
    expect(tokens).toEqual([
      { text: "bar", scopes: ["source.child", "keyword.base"] },
      { text: " ", scopes: ["source.child"] },
      { text: "baz", scopes: ["source.child", "keyword.child"] },
      { text: " foo", scopes: ["source.child"] },
    ]);
  });

  it("supports prototype, meta_include_prototype: false, and with_prototype", () => {
    const syntax = `
%YAML 1.2
---
scope: source.proto
version: 2
contexts:
  prototype:
    - match: '//.*$'
      scope: comment.line
  main:
    - match: '"'
      push: string
    - match: '\\{'
      push: block
      with_prototype:
        - match: '\\$'
          scope: keyword.injected
  string:
    - meta_include_prototype: false
    - meta_scope: string.quoted
    - match: '"'
      pop: true
  block:
    - match: '"'
      push: string
    - match: '\\}'
      pop: true
`;
    const [tokens] = highlightText(
      { "Packages/Proto/Proto.sublime-syntax": syntax },
      "Packages/Proto/Proto.sublime-syntax",
      '"//not-comment" {"$" //comment\n}',
    );
    // Inside first string, prototype comment is disabled
    expect(tokens[0]).toEqual({
      text: '"//not-comment"',
      scopes: ["source.proto", "string.quoted"],
    });
    // Inside block -> string, with_prototype '$' STILL fires even though string has meta_include_prototype: false!
    const dollarTok = tokens.find((t) => t.text === "$");
    expect(dollarTok?.scopes).toEqual([
      "source.proto",
      "string.quoted",
      "keyword.injected",
    ]);
  });

  it("supports embed and preemptive escape even inside nested string", () => {
    const js = `
%YAML 1.2
---
scope: source.js
version: 2
contexts:
  main:
    - match: '"'
      push: string
    - match: '\\bvar\\b'
      scope: storage.type
  string:
    - meta_scope: string.quoted
    - match: '"'
      pop: true
`;
    const html = `
%YAML 1.2
---
scope: text.html
version: 2
contexts:
  main:
    - match: '<script>'
      scope: entity.name.tag.open
      embed: scope:source.js
      embed_scope: meta.embedded.js
      escape: '(?=</script>)'
    - match: '</script>'
      scope: entity.name.tag.close
`;
    const [tokens] = highlightText(
      {
        "Packages/JS/JS.sublime-syntax": js,
        "Packages/HTML/HTML.sublime-syntax": html,
      },
      "Packages/HTML/HTML.sublime-syntax",
      '<script>var x = "unterminated</script>',
    );

    expect(tokens).toEqual([
      { text: "<script>", scopes: ["text.html", "entity.name.tag.open"] },
      { text: "var", scopes: ["text.html", "meta.embedded.js", "storage.type"] },
      { text: " x = ", scopes: ["text.html", "meta.embedded.js"] },
      { text: '"unterminated', scopes: ["text.html", "meta.embedded.js", "string.quoted"] },
      { text: "</script>", scopes: ["text.html", "entity.name.tag.close"] },
    ]);
  });

  it("handles nested captures by interval order", () => {
    const syntax = `
%YAML 1.2
---
scope: source.cap
version: 2
contexts:
  main:
    - match: '((\\w+)\\s*=\\s*(\\d+))'
      captures:
        1: meta.assign
        2: variable.other
        3: constant.numeric
`;
    const [tokens] = highlightText(
      { "Packages/Cap/Cap.sublime-syntax": syntax },
      "Packages/Cap/Cap.sublime-syntax",
      "x = 42",
    );
    expect(tokens).toEqual([
      { text: "x", scopes: ["source.cap", "meta.assign", "variable.other"] },
      { text: " = ", scopes: ["source.cap", "meta.assign"] },
      { text: "42", scopes: ["source.cap", "meta.assign", "constant.numeric"] },
    ]);
  });
});
