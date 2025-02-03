// Sublime Text / TextMate Scope Selector parser and matcher.
// Supports descendant paths, `,` / `|` (union), `&` (intersection), `-` (exclusion),
// and parentheses `(...)`. Shared by both symbol indexing and theme styling.

export interface ScopeSelector {
  readonly raw: string;
  matches(scopeStack: readonly string[]): boolean;
  // Returns 0 if no match, otherwise a positive specificity score.
  score(scopeStack: readonly string[]): number;
}

interface PathNode {
  readonly kind: "path";
  readonly atoms: readonly string[];
}

interface BinaryNode {
  readonly kind: "or" | "and" | "minus";
  readonly left: AstNode;
  readonly right: AstNode;
}

interface NotNode {
  readonly kind: "not";
  readonly operand: AstNode;
}

type AstNode = PathNode | BinaryNode | NotNode;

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

function countSegments(scope: string): number {
  let count = 1;
  for (let i = 0; i < scope.length; i++) {
    if (scope.charCodeAt(i) == 46 /* '.' */) count++;
  }
  return count;
}

function atomPrefixScore(actual: string, expected: string): number {
  if (expected == "*") return 1;
  if (actual == expected) {
    return countSegments(expected) * 2 + 1;
  }
  if (actual.startsWith(expected) && actual.charCodeAt(expected.length) == 46 /* '.' */) {
    return countSegments(expected) * 2;
  }
  return 0;
}

function scorePath(atoms: readonly string[], stack: readonly string[]): number {
  let stackIdx = stack.length - 1;
  let atomIdx = atoms.length - 1;
  let totalScore = 0;

  while (atomIdx >= 0 && stackIdx >= 0) {
    const segScore = atomPrefixScore(stack[stackIdx], atoms[atomIdx]);
    if (segScore > 0) {
      totalScore += segScore * (stackIdx + 1) * (atomIdx == atoms.length - 1 ? 100 : 1);
      atomIdx--;
    }
    stackIdx--;
  }

  return atomIdx < 0 ? totalScore : 0;
}

function evalScore(node: AstNode, stack: readonly string[]): number {
  switch (node.kind) {
    case "path":
      return scorePath(node.atoms, stack);
    case "or": {
      const l = evalScore(node.left, stack);
      const r = evalScore(node.right, stack);
      return l >= r ? l : r;
    }
    case "and": {
      const l = evalScore(node.left, stack);
      if (l == 0) return 0;
      const r = evalScore(node.right, stack);
      return r == 0 ? 0 : l + r;
    }
    case "minus": {
      const l = evalScore(node.left, stack);
      if (l == 0) return 0;
      return evalScore(node.right, stack) > 0 ? 0 : l;
    }
    case "not":
      return evalScore(node.operand, stack) > 0 ? 0 : 1;
  }
}

export class CompiledScopeSelector implements ScopeSelector {
  readonly raw: string;
  private readonly ast: AstNode;

  constructor(selector: string) {
    this.raw = selector.trim();
    this.ast = parseAst(this.raw);
  }

  score(scopeStack: readonly string[]): number {
    return evalScore(this.ast, scopeStack);
  }

  matches(scopeStack: readonly string[]): boolean {
    return evalScore(this.ast, scopeStack) > 0;
  }
}

export function parseSelector(selector: string): ScopeSelector {
  return new CompiledScopeSelector(selector);
}
