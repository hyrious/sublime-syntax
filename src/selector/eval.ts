import type { SelectorAstNode } from "../ir.ts";

export interface ScopeSelector {
  readonly raw: string;
  matches(scopeStack: readonly string[]): boolean;
  // Returns 0 if no match, otherwise a positive specificity score.
  score(scopeStack: readonly string[]): number;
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
  if (expected.charCodeAt(expected.length - 1) == 46 /* '.' */) {
    if (actual.startsWith(expected) && actual.length > expected.length) {
      return countSegments(expected.slice(0, -1)) * 2;
    }
    return 0;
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

  // Sublime Text / TextMate specificity: deeper matched scopes always dominate shallower ones;
  // ties at the same depth are broken by matched dot-segment count, then by parent matches.
  // Relative negative exponents (32^(stackIdx - stack.length)) keep scores in (0, 1) at any depth.
  while (atomIdx >= 0 && stackIdx >= 0) {
    const segScore = atomPrefixScore(stack[stackIdx], atoms[atomIdx]);
    if (segScore > 0) {
      totalScore += Math.min(31, segScore) * 32 ** (stackIdx - stack.length);
      atomIdx--;
    }
    stackIdx--;
  }

  return atomIdx < 0 ? (totalScore || Number.MIN_VALUE) : 0;
}

export function evalSelectorScore(node: SelectorAstNode, stack: readonly string[]): number {
  switch (node.kind) {
    case "path":
      return scorePath(node.atoms, stack);
    case "or": {
      const l = evalSelectorScore(node.left, stack);
      const r = evalSelectorScore(node.right, stack);
      return l >= r ? l : r;
    }
    case "and": {
      const l = evalSelectorScore(node.left, stack);
      if (l == 0) return 0;
      const r = evalSelectorScore(node.right, stack);
      return r == 0 ? 0 : l + r;
    }
    case "minus": {
      const l = evalSelectorScore(node.left, stack);
      if (l == 0) return 0;
      return evalSelectorScore(node.right, stack) > 0 ? 0 : l;
    }
    case "not":
      return evalSelectorScore(node.operand, stack) > 0 ? 0 : 1;
  }
}

export function createSelectorFromAst(raw: string, ast: SelectorAstNode): ScopeSelector {
  return {
    raw,
    score(scopeStack: readonly string[]): number {
      return evalSelectorScore(ast, scopeStack);
    },
    matches(scopeStack: readonly string[]): boolean {
      return evalSelectorScore(ast, scopeStack) > 0;
    },
  };
}
