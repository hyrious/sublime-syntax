import type { SelectorAstNode } from "../ir.ts";

export interface ScopeSelector {
  readonly raw: string;
  readonly ast?: SelectorAstNode;
  matches(scopeStack: readonly string[]): boolean;
  // Returns 0 if no match, otherwise a positive specificity score.
  score(scopeStack: readonly string[]): number;
  // Returns the sorted scopeStack indices matched by the winning branch (empty if no match).
  matchedIndices(scopeStack: readonly string[]): number[];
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

// Every successful match must contain the last atom of at least one positive path.
// Exclusions and negation still need the full selector evaluation.
export function isSelectorCandidate(node: SelectorAstNode, scope: string): boolean {
  switch (node.kind) {
    case "path":
      return !node.atoms.length || atomPrefixScore(scope, node.atoms[node.atoms.length - 1]) > 0;
    case "or":
      return isSelectorCandidate(node.left, scope) || isSelectorCandidate(node.right, scope);
    case "and":
      return isSelectorCandidate(node.right, scope);
    case "minus":
      return isSelectorCandidate(node.left, scope);
    case "not":
      return true;
  }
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

interface MatchResult {
  readonly score: number;
  readonly matchedIndices: number[];
}

const NO_MATCH: MatchResult = { score: 0, matchedIndices: [] };

function scorePathWithIndices(atoms: readonly string[], stack: readonly string[]): MatchResult {
  let stackIdx = stack.length - 1;
  let atomIdx = atoms.length - 1;
  let totalScore = 0;
  const matched: number[] = [];

  while (atomIdx >= 0 && stackIdx >= 0) {
    const segScore = atomPrefixScore(stack[stackIdx], atoms[atomIdx]);
    if (segScore > 0) {
      totalScore += Math.min(31, segScore) * 32 ** (stackIdx - stack.length);
      matched.push(stackIdx);
      atomIdx--;
    }
    stackIdx--;
  }

  if (atomIdx >= 0) return NO_MATCH;
  matched.reverse();
  return { score: totalScore || Number.MIN_VALUE, matchedIndices: matched };
}

function mergeSortedIndices(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] < b[j]) {
      out.push(a[i++]);
    } else if (b[j] < a[i]) {
      out.push(b[j++]);
    } else {
      out.push(a[i]);
      i++;
      j++;
    }
  }
  while (i < a.length) out.push(a[i++]);
  while (j < b.length) out.push(b[j++]);
  return out;
}

function evalSelectorMatch(node: SelectorAstNode, stack: readonly string[]): MatchResult {
  switch (node.kind) {
    case "path":
      return scorePathWithIndices(node.atoms, stack);
    case "or": {
      const l = evalSelectorMatch(node.left, stack);
      const r = evalSelectorMatch(node.right, stack);
      return l.score >= r.score ? l : r;
    }
    case "and": {
      const l = evalSelectorMatch(node.left, stack);
      if (l.score == 0) return NO_MATCH;
      const r = evalSelectorMatch(node.right, stack);
      if (r.score == 0) return NO_MATCH;
      return {
        score: l.score + r.score,
        matchedIndices: mergeSortedIndices(l.matchedIndices, r.matchedIndices),
      };
    }
    case "minus": {
      const l = evalSelectorMatch(node.left, stack);
      if (l.score == 0) return NO_MATCH;
      return evalSelectorScore(node.right, stack) > 0 ? NO_MATCH : l;
    }
    case "not":
      return evalSelectorScore(node.operand, stack) > 0 ? NO_MATCH : { score: 1, matchedIndices: [] };
  }
}

export function evalSelectorMatchedIndices(node: SelectorAstNode, stack: readonly string[]): number[] {
  return evalSelectorMatch(node, stack).matchedIndices;
}

export function createSelectorFromAst(raw: string, ast: SelectorAstNode): ScopeSelector {
  return {
    raw,
    ast,
    score(scopeStack: readonly string[]): number {
      return evalSelectorScore(ast, scopeStack);
    },
    matches(scopeStack: readonly string[]): boolean {
      return evalSelectorScore(ast, scopeStack) > 0;
    },
    matchedIndices(scopeStack: readonly string[]): number[] {
      return evalSelectorMatchedIndices(ast, scopeStack);
    },
  };
}
