// Sublime Text / TextMate Scope Selector parser and matcher.
// Supports descendant paths, `,` / `|` (union), `&` (intersection), `-` (exclusion),
// and parentheses `(...)`. Shared by both symbol indexing and theme styling.

import type { SelectorAstNode } from "../ir.ts";
import {
  createSelectorFromAst,
  evalSelectorMatchedIndices,
  evalSelectorScore,
  type ScopeSelector,
} from "./eval.ts";

export {
  createSelectorFromAst,
  evalSelectorMatchedIndices,
  evalSelectorScore,
  type ScopeSelector,
} from "./eval.ts";

type AstNode = SelectorAstNode;

type TokenKind = "atom" | "," | "|" | "&" | "-" | "(" | ")" | "eof";

interface LexToken {
  readonly kind: TokenKind;
  readonly value: string;
}

function isBoundaryChar(ch: string): boolean {
  return (
    ch == " " ||
    ch == "\t" ||
    ch == "\r" ||
    ch == "\n" ||
    ch == "," ||
    ch == "|" ||
    ch == "&" ||
    ch == "(" ||
    ch == ")"
  );
}

function tokenize(input: string): LexToken[] {
  const tokens: LexToken[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (ch == " " || ch == "\t" || ch == "\r" || ch == "\n") {
      i++;
      continue;
    }
    if (ch == "," || ch == "|" || ch == "&" || ch == "(" || ch == ")") {
      tokens.push({ kind: ch, value: ch });
      i++;
      continue;
    }
    if (ch == "-") {
      const next = input[i + 1];
      const prev = i > 0 ? input[i - 1] : " ";
      if (
        isBoundaryChar(prev) &&
        (next == null || next == " " || next == "\t" || next == "(" || /[A-Za-z0-9_*]/.test(next))
      ) {
        tokens.push({ kind: "-", value: "-" });
        i++;
        continue;
      }
    }

    const start = i;
    while (i < len && !isBoundaryChar(input[i])) {
      i++;
    }
    if (i > start) {
      tokens.push({ kind: "atom", value: input.slice(start, i) });
    }
  }

  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

function parseAst(input: string): AstNode {
  const tokens = tokenize(input);
  let pos = 0;

  function parseUnion(): AstNode {
    let left = parseComposite();
    while (tokens[pos].kind == "," || tokens[pos].kind == "|") {
      pos++;
      const right = parseComposite();
      left = { kind: "or", left, right };
    }
    return left;
  }

  function parseComposite(): AstNode {
    let left = parsePrimary();
    while (tokens[pos].kind == "-" || tokens[pos].kind == "&") {
      const op = tokens[pos++].kind;
      const right = parsePrimary();
      left = { kind: op == "-" ? "minus" : "and", left, right };
    }
    return left;
  }

  function parsePrimary(): AstNode {
    if (tokens[pos].kind == "-") {
      pos++;
      return { kind: "not", operand: parsePrimary() };
    }
    if (tokens[pos].kind == "(") {
      pos++;
      const inner = parseUnion();
      if (tokens[pos].kind == ")") {
        pos++;
      }
      return inner;
    }
    return parsePath();
  }

  function parsePath(): AstNode {
    const atoms: string[] = [];
    while (tokens[pos].kind == "atom") {
      atoms.push(tokens[pos++].value);
    }
    if (atoms.length == 0) {
      throw new Error(`Invalid scope selector "${input}": expected scope atom`);
    }
    return { kind: "path", atoms };
  }

  const ast = parseUnion();
  if (tokens[pos].kind != "eof") {
    throw new Error(
      `Invalid scope selector "${input}": unexpected token "${tokens[pos].value}"`,
    );
  }
  return ast;
}

export function parseSelectorAst(selector: string): SelectorAstNode {
  return parseAst(selector.trim());
}

export class CompiledScopeSelector implements ScopeSelector {
  readonly raw: string;
  readonly ast: SelectorAstNode;

  constructor(selector: string) {
    this.raw = selector.trim();
    this.ast = parseAst(this.raw);
  }

  score(scopeStack: readonly string[]): number {
    return evalSelectorScore(this.ast, scopeStack);
  }

  matches(scopeStack: readonly string[]): boolean {
    return evalSelectorScore(this.ast, scopeStack) > 0;
  }

  matchedIndices(scopeStack: readonly string[]): number[] {
    return evalSelectorMatchedIndices(this.ast, scopeStack);
  }
}

export function parseSelector(selector: string): ScopeSelector {
  return new CompiledScopeSelector(selector);
}
