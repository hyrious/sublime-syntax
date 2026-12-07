import { describe, expect, it } from "vitest";
import { compileSyntax } from "../src/compiler/index.ts";
import { createHighlighter } from "../src/core.ts";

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

  it("inspects scopes and context stacks on demand via inspectPosition using cached line states", () => {
    const js = `
%YAML 1.2
---
scope: source.js
version: 2
contexts:
  main:
    - match: '"'
      push: string
    - match: '\\('
      branch_point: paren
      branch:
        - try_arrow
        - fallback_group
  string:
    - meta_scope: string.quoted
    - match: '"'
      pop: true
  try_arrow:
    - match: '\\)'
      set: after_paren
    - match: '\\w+'
      scope: variable.parameter
  after_paren:
    - match: '=>'
      scope: storage.type.function.arrow
      pop: true
    - match: '\\S'
      fail: paren
  fallback_group:
    - match: '\\)'
      pop: true
    - match: '\\w+'
      scope: variable.other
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
    const ir = compileSyntax({
      entry: "Packages/HTML/HTML.sublime-syntax",
      files: {
        "Packages/JS/JS.sublime-syntax": js,
        "Packages/HTML/HTML.sublime-syntax": html,
      },
    });
    const hl = createHighlighter(ir);
    const lines = [
      '<script>"hi" (a) + 1\n',
      '"next"</script>',
    ];
    const { lineResults } = hl.highlightDocument(lines);

    // Verify lineResults[0].endState is an independent snapshot (not mutated by line 1's </script> escape).
    const ctxNames = (ids: readonly number[]) =>
      ids.map((id) => ir.contexts[id].name?.replace(/^Packages\/[^/]+\//, ""));
    expect(ctxNames(lineResults[0].endState.contextStack.map((f) => f.contextId))).toEqual([
      "HTML.sublime-syntax#main",
      "JS.sublime-syntax#main",
    ]);
    expect(ctxNames(lineResults[1].endState.contextStack.map((f) => f.contextId))).toEqual([
      "HTML.sublime-syntax#main",
    ]);

    const inspect = (lineIdx: number, col: number) => {
      const startState = lineIdx == 0 ? hl.createState() : lineResults[lineIdx - 1].endState;
      const res = hl.inspectPosition(lines[lineIdx], col, startState);
      return {
        scopes: res.scopes.map((id) => ir.scopes[id]),
        contexts: ctxNames(res.contexts),
      };
    };

    // Line 0: `<script>` at col 0
    expect(inspect(0, 0)).toEqual({
      scopes: ["text.html", "entity.name.tag.open"],
      contexts: ["HTML.sublime-syntax#main"],
    });
    // Line 0: `"hi"` at col 9 ('h')
    expect(inspect(0, 9)).toEqual({
      scopes: ["text.html", "meta.embedded.js", "string.quoted"],
      contexts: ["HTML.sublime-syntax#main", "JS.sublime-syntax#main", "JS.sublime-syntax#string"],
    });
    // Line 0: `(a) + 1` -> same-line branch failed on '+', rewound to fallback_group -> 'a' at col 14
    expect(inspect(0, 14)).toEqual({
      scopes: ["text.html", "meta.embedded.js", "variable.other"],
      contexts: ["HTML.sublime-syntax#main", "JS.sublime-syntax#main", "JS.sublime-syntax#fallback_group"],
    });
    // Line 0: `+` at col 17 (after ')' popped fallback_group)
    expect(inspect(0, 17)).toEqual({
      scopes: ["text.html", "meta.embedded.js"],
      contexts: ["HTML.sublime-syntax#main", "JS.sublime-syntax#main"],
    });

    // Line 1: `"next"` at col 1 (starts from cached lineResults[0].endState)
    expect(inspect(1, 1)).toEqual({
      scopes: ["text.html", "meta.embedded.js", "string.quoted"],
      contexts: ["HTML.sublime-syntax#main", "JS.sublime-syntax#main", "JS.sublime-syntax#string"],
    });
    // Line 1: `</script>` at col 6 (escaped back to HTML#main)
    expect(inspect(1, 6)).toEqual({
      scopes: ["text.html", "entity.name.tag.close"],
      contexts: ["HTML.sublime-syntax#main"],
    });
  });

  it("supports cross-pattern backreferences (\\1, \\3) for Ruby-style heredocs and custom delimiters", () => {
    const src = `
%YAML 1.2
---
scope: source.mini-ruby
version: 2
contexts:
  main:
    - match: '(<<[-~])(["'']?)(\\w+)(\\2)'
      captures:
        1: punctuation.definition.heredoc
        3: entity.name.tag.heredoc
      push: [heredoc-body, trailing-line]
    - match: '%q([^\\w\\s])'
      scope: punctuation.definition.string.begin
      push:
        - meta_scope: string.quoted.other
        - match: '\\1'
          scope: punctuation.definition.string.end
          pop: true
    - match: ':[a-z_]+'
      scope: constant.other.symbol
    - match: '\\b\\d+\\b'
      scope: constant.numeric
  trailing-line:
    - clear_scopes: 1
    - match: '^'
      pop: true
    - include: main
  heredoc-body:
    - meta_scope: string.unquoted.heredoc
    - match: '^\\s*(\\3)$'
      captures:
        1: entity.name.tag.heredoc
      pop: true
`;
    const ir = compileSyntax({ entry: "mini-ruby.sublime-syntax", files: { "mini-ruby.sublime-syntax": src } });
    const hl = createHighlighter(ir);
    const lines = [
      "foo(<<-EOF, 1, :sym)",
      "  hello heredoc",
      "  EOF",
      "s = %q|hi| + 2",
    ];
    const tokenized = hl.tokenizeDocument(lines);
    const toView = (lineIdx: number) =>
      tokenized[lineIdx].map((t) => ({
        text: lines[lineIdx].slice(t.start, t.end),
        scopes: t.scopes.map((id) => ir.scopes[id]),
      }));

    // Line 0: `1` and `:sym` after `<<-EOF` are parsed as normal code (not heredoc string)
    expect(toView(0)).toContainEqual({
      text: "EOF",
      scopes: ["source.mini-ruby", "entity.name.tag.heredoc"],
    });
    expect(toView(0)).toContainEqual({
      text: "1",
      scopes: ["source.mini-ruby", "constant.numeric"],
    });
    expect(toView(0)).toContainEqual({
      text: ":sym",
      scopes: ["source.mini-ruby", "constant.other.symbol"],
    });

    // Line 1: body is inside heredoc string
    expect(toView(1)).toEqual([
      { text: "  hello heredoc", scopes: ["source.mini-ruby", "string.unquoted.heredoc"] },
    ]);

    // Line 2: indented EOF closes the heredoc via \3 backreference
    expect(toView(2)).toContainEqual({
      text: "EOF",
      scopes: ["source.mini-ruby", "string.unquoted.heredoc", "entity.name.tag.heredoc"],
    });

    // Line 3: back in main; `%q|hi|` uses \1 with regex-special char `|` escaped properly
    expect(toView(3)).toContainEqual({
      text: "hi",
      scopes: ["source.mini-ruby", "string.quoted.other"],
    });
    expect(toView(3)).toContainEqual({
      text: "2",
      scopes: ["source.mini-ruby", "constant.numeric"],
    });
  });

  it("rewinds past exhausted branch alternatives and preserves scope order on zero-width multi-set with clear_scopes", () => {
    const src = `
%YAML 1.2
---
scope: source.branch-edge
version: 2
contexts:
  main:
    - match: '(?=\\{)'
      branch_point: brace
      branch:
        - brace-seq
    - match: '\\{'
      scope: punctuation.block.begin
      push: block
    - match: '(?=fn\\b)'
      push: fn-begin
  brace-seq:
    - match: '\\{'
      scope: punctuation.interp.begin
      push:
        - match: '\\d+\\}'
          pop: 2
        - match: '\\s'
          fail: brace
  block:
    - meta_scope: meta.block
    - match: '\\}'
      scope: punctuation.block.end
      pop: true
  fn-begin:
    - meta_scope: meta.fn
    - match: ''
      set:
        - fn-body
        - fn-header
  fn-body:
    - meta_content_scope: meta.fn
    - match: ';'
      pop: true
  fn-header:
    - clear_scopes: 1
    - meta_content_scope: meta.fn.name
    - match: 'fn'
      scope: keyword.fn
      pop: true
`;
    const ir = compileSyntax({ entry: "edge.sublime-syntax", files: { "edge.sublime-syntax": src } });
    const hl = createHighlighter(ir);
    const lines = ["{ hi }", "fn;"];
    const tokenized = hl.tokenizeDocument(lines);
    const toView = (lineIdx: number) =>
      tokenized[lineIdx].map((t) => ({
        text: lines[lineIdx].slice(t.start, t.end),
        scopes: t.scopes.map((id) => ir.scopes[id]),
      }));

    // Line 0: brace-seq fails on space and has no more alternatives -> rewinds and matches `{` as block
    expect(toView(0)[0]).toEqual({
      text: "{",
      scopes: ["source.branch-edge", "meta.block", "punctuation.block.begin"],
    });
    expect(toView(0)[toView(0).length - 1]).toEqual({
      text: "}",
      scopes: ["source.branch-edge", "meta.block", "punctuation.block.end"],
    });

    // Line 1: fn-header clears `meta.fn` (not `source.branch-edge`), and `;` pops cleanly back to root
    expect(toView(1)).toEqual([
      { text: "fn", scopes: ["source.branch-edge", "keyword.fn"] },
      { text: ";", scopes: ["source.branch-edge"] },
    ]);
  });

  it("terminates when a zero-width push/pop cycle contains a branch that fails after forced advance", () => {
    const src = `%YAML 1.2
---
name: ZeroWidthBranchCycle
scope: source.zw-branch
version: 2
contexts:
  main:
    - match: '\\['
      push: tuple
  tuple:
    - match: '\\]'
      pop: true
    - match: '(?=\\S)'
      push:
        - elem-body
        - maybe-label
  maybe-label:
    - match: ''
      branch_point: label
      branch:
        - label-check
        - imm-pop
      pop: true
  label-check:
    - match: '[a-z]+'
      scope: variable.label
      set: label-colon
    - match: '(?=\\S)'
      pop: true
  label-colon:
    - match: ':'
      pop: true
    - match: '(?=\\S)'
      fail: label
  imm-pop:
    - match: ''
      pop: true
  elem-body:
    - match: '(?=\\S)'
      pop: true
`;
    const ir = compileSyntax({ entry: "zw.sublime-syntax", files: { "zw.sublime-syntax": src } });
    const hl = createHighlighter(ir);
    const lines = ["[%r!]\n"];
    const tokenized = hl.tokenizeDocument(lines);
    expect(tokenized).toHaveLength(1);
    expect(tokenized[0].length).toBeGreaterThan(0);
  });

  it("breaks multi-context zero-width push/pop cycles at the pre-push depth without leaking inner scopes", () => {
    // Mirrors official SQL.sublime-syntax on `WHERE owner = $1`:
    // `expect-column-names` pushes [maybe-operator, column-name, single-identifier] at `$`,
    // `single-identifier` -> `column-name` pop cleanly at `$`, and `maybe-operator` would land
    // back on the pre-push depth; Sublime Text / syntect advance past `$` inside `maybe-operator`
    // (after `meta.column-name.sql` has popped), allowing `1` to match `constant.numeric`.
    const src = `%YAML 1.2
---
name: ZeroWidthSQLCycle
scope: source.sql
version: 2
contexts:
  main:
    - match: '\\b\\d+\\b'
      scope: constant.numeric.sql
    - match: '='
      scope: keyword.operator.sql
    - match: '(?=\\S)'
      push: [maybe-operator, column-name, single-identifier]
  column-name:
    - meta_content_scope: meta.column-name.sql
    - match: ''
      pop: true
  single-identifier:
    - match: ''
      set: [maybe-accessor, identifier-part]
  maybe-accessor:
    - match: ''
      pop: true
  identifier-part:
    - match: '(?!\\w)'
      pop: true
  maybe-operator:
    - match: '(?=\\S)'
      pop: true
`;
    const ir = compileSyntax({ entry: "sql.sublime-syntax", files: { "sql.sublime-syntax": src } });
    const hl = createHighlighter(ir);
    const line = "owner = $1";
    const tokens = hl.tokenizeDocument([line])[0].map((t) => ({
      text: line.slice(t.start, t.end),
      scopes: t.scopes.map((id) => ir.scopes[id]),
    }));

    expect(tokens).toEqual([
      { text: "owner", scopes: ["source.sql", "meta.column-name.sql"] },
      { text: " ", scopes: ["source.sql"] },
      { text: "=", scopes: ["source.sql", "keyword.operator.sql"] },
      { text: " ", scopes: ["source.sql"] },
      { text: "$", scopes: ["source.sql"] },
      { text: "1", scopes: ["source.sql", "constant.numeric.sql"] },
    ]);
  });

  it("does not treat a non-consuming pop: N landing below pre-push depth as a loop", () => {
    const src = `%YAML 1.2
---
name: PopBelowPreDepth
scope: source.test
version: 2
contexts:
  main:
    - match: open
      scope: test.open
      push: wrapper
    - match: y
      scope: test.main.y
    - match: z
      scope: test.main.z
  wrapper:
    - meta_scope: test.wrapper
    - match: ''
      branch_point: fallback
      branch:
        - try
        - give-up
  try:
    - match: x
      scope: test.try.match
    - match: '(?=y)'
      fail: fallback
  give-up:
    - match: ''
      pop: 2
`;
    const ir = compileSyntax({ entry: "pop2.sublime-syntax", files: { "pop2.sublime-syntax": src } });
    const hl = createHighlighter(ir);
    const line = "openyz";
    const tokens = hl.tokenizeDocument([line])[0].map((t) => ({
      text: line.slice(t.start, t.end),
      scopes: t.scopes.map((id) => ir.scopes[id]),
    }));

    expect(tokens).toEqual([
      { text: "open", scopes: ["source.test", "test.wrapper", "test.open"] },
      { text: "y", scopes: ["source.test", "test.main.y"] },
      { text: "z", scopes: ["source.test", "test.main.z"] },
    ]);
  });
});
