import { describe, expect, it } from "vitest";
import { compileSyntax } from "../src/compiler/index.ts";
import { createHighlighter } from "../src/core.ts";
import { runSyntaxTest } from "./syntax-test-runner";

const JSON_SYNTAX = `
%YAML 1.2
---
name: JSON
scope: source.json
version: 2

contexts:
  main:
    - include: value

  comments:
    - match: '//.*$'
      scope: comment.line.double-slash.json

  value:
    - include: comments
    - include: constant
    - include: number
    - include: string
    - include: array
    - include: object

  constant:
    - match: '\\b(?:true|false|null)\\b'
      scope: constant.language.json

  number:
    - match: '-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?'
      scope: constant.numeric.json

  string:
    - match: '"'
      scope: punctuation.definition.string.begin.json
      push:
        - meta_scope: string.quoted.double.json
        - match: '\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4})'
          scope: constant.character.escape.json
        - match: '"'
          scope: punctuation.definition.string.end.json
          pop: true

  array:
    - match: '\\['
      scope: punctuation.section.sequence.begin.json
      push:
        - meta_scope: meta.sequence.json
        - match: '\\]'
          scope: punctuation.section.sequence.end.json
          pop: true
        - match: ','
          scope: punctuation.separator.sequence.json
        - include: value

  object:
    - match: '\\{'
      scope: punctuation.section.mapping.begin.json
      push:
        - meta_scope: meta.mapping.json
        - match: '\\}'
          scope: punctuation.section.mapping.end.json
          pop: true
        - match: '"'
          scope: punctuation.definition.string.begin.json
          push:
            - meta_scope: meta.mapping.key.json string.quoted.double.json
            - match: '"'
              scope: punctuation.definition.string.end.json
              pop: true
        - match: ':'
          scope: punctuation.separator.mapping.key-value.json
          push:
            - meta_scope: meta.mapping.value.json
            - match: '(?=,|\\})'
              pop: true
            - include: value
        - match: ','
          scope: punctuation.separator.mapping.pair.json
`;

const JSON_SYNTAX_TEST = `// SYNTAX TEST "Packages/JSON/JSON.sublime-syntax"
{
// <- source.json meta.mapping.json punctuation.section.mapping.begin.json
  "name": "sublime\\n",
//^^^^^^ meta.mapping.key.json string.quoted.double.json
//      ^ punctuation.separator.mapping.key-value.json
//        ^^^^^^^^^^^ meta.mapping.value.json string.quoted.double.json
//                ^^ constant.character.escape.json
  "nums": [1, -2.5e10, true, null]
//         ^ meta.sequence.json constant.numeric.json
//            ^^^^^^^ constant.numeric.json
//                     ^^^^ constant.language.json
//                           ^^^^ constant.language.json
}
// <- source.json meta.mapping.json punctuation.section.mapping.end.json
`;

describe("Sublime syntax_test runner", () => {
  it("passes JSON v2 syntax_test assertions", () => {
    const ir = compileSyntax({
      entry: "Packages/JSON/JSON.sublime-syntax",
      files: { "Packages/JSON/JSON.sublime-syntax": JSON_SYNTAX },
    });
    const hl = createHighlighter(ir);
    const result = runSyntaxTest(hl, JSON_SYNTAX_TEST);
    expect(result.failures).toEqual([]);
    expect(result.passed).toBe(10);
  });
});
