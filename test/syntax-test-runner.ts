import { parseSelector, type Highlighter, type Token } from "../src/core.ts";

export interface SyntaxTestFailure {
  assertionLine: number;
  targetLine: number;
  column: number;
  expected: string;
  actualScopes: string[];
  message: string;
}

export interface SyntaxTestResult {
  passed: number;
  failures: SyntaxTestFailure[];
}

function stackMatchesSelector(stack: readonly string[], selector: string): boolean {
  try {
    return parseSelector(selector).matches(stack);
  } catch {
    // Sublime's C++ selector parser is lenient and stops at unexpected trailing tokens
    // (e.g. `JavaScript/tests/syntax_test_js.js` has a typo `-comment() {}`).
    const cleaned = selector.replace(/\s*\([^)]*\).*$/, "").trim();
    if (cleaned.length > 0 && cleaned !== selector) {
      return parseSelector(cleaned).matches(stack);
    }
    throw new Error(`Invalid scope selector "${selector}"`);
  }
}

/**
 * Convert a 0-based Unicode codepoint column (used by Sublime Text syntax tests)
 * into a 0-based UTF-16 code unit index in `lineText`.
 */
function codepointColToUtf16(lineText: string, cpCol: number): number {
  let cp = 0;
  let i = 0;
  while (i < lineText.length && cp < cpCol) {
    const code = lineText.charCodeAt(i);
    i += code >= 0xd800 && code <= 0xdbff && i + 1 < lineText.length ? 2 : 1;
    cp++;
  }
  return i;
}

/** Count Unicode codepoints in `str`. */
function codepointLength(str: string): number {
  let cp = 0;
  for (let i = 0; i < str.length; ) {
    const code = str.charCodeAt(i);
    i += code >= 0xd800 && code <= 0xdbff && i + 1 < str.length ? 2 : 1;
    cp++;
  }
  return cp;
}

function scopesAtColumn(tokens: readonly Token[], scopeNames: readonly string[], col: number): string[] {
  for (const tok of tokens) {
    if (col >= tok.start && col < tok.end) {
      return tok.scopes.map((id) => scopeNames[id]);
    }
  }
  // If assertion points past EOL (e.g. newline column), use the last token's scopes (Sublime behavior)
  if (tokens.length > 0 && col >= tokens[tokens.length - 1].end) {
    return tokens[tokens.length - 1].scopes.map((id) => scopeNames[id]);
  }
  return [];
}

/**
 * Minimal Sublime Text `syntax_test_*` runner.
 * Supports `// SYNTAX TEST "..."`, `^^^ scope`, and `<- scope` assertions.
 */
export function runSyntaxTest(
  highlighter: Highlighter,
  testSource: string,
): SyntaxTestResult {
  const rawLines = testSource.split("\n");
  if (rawLines.length === 0) {
    return { passed: 0, failures: [] };
  }

  const headerMatch = /^(.*?)\s*SYNTAX TEST\s+"([^"]+)"(?:\s+(.*?))?\s*$/.exec(rawLines[0]);
  if (!headerMatch) {
    throw new Error(`Invalid syntax test header on line 1: ${JSON.stringify(rawLines[0])}`);
  }
  const commentToken = headerMatch[1];
  const commentEndToken = (headerMatch[3] ?? "").trim();

  const linesWithNewline = rawLines.map((lineText, i) =>
    i < rawLines.length - 1 ? lineText + "\n" : lineText,
  );
  const allTokens = highlighter.tokenizeDocument(linesWithNewline);

  let lastTargetLine = 0;
  let lastTargetLineText = "";
  let lastTargetTokens: Token[] = [];

  let passed = 0;
  const failures: SyntaxTestFailure[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineText = rawLines[i];
    const tokens = allTokens[i];

    if (i === 0) {
      lastTargetLine = 1;
      lastTargetLineText = lineText;
      lastTargetTokens = tokens;
      continue;
    }

    // Check if this line is an assertion line
    const trimmedStart = lineText.trimStart();
    const isCommentLine =
      commentToken.length > 0 && trimmedStart.startsWith(commentToken);

    if (isCommentLine) {
      const commentStartCol = lineText.indexOf(commentToken);
      const afterCommentIdx = commentStartCol + commentToken.length;
      let rest = lineText.slice(afterCommentIdx);
      if (commentEndToken.length > 0) {
        const endIdx = rest.lastIndexOf(commentEndToken);
        if (endIdx !== -1) {
          rest = rest.slice(0, endIdx);
        }
      }

      // `<- scope` assertion (points to the start column of the comment token, per Sublime spec)
      const arrowMatch = /^\s*<-+(?:\s+(.*))?\s*$/.exec(rest);
      if (arrowMatch) {
        const selector = (arrowMatch[1] ?? "").trim();
        if (selector.length === 0) continue;
        const cpCol = codepointLength(lineText.slice(0, commentStartCol));
        const utf16Col = codepointColToUtf16(lastTargetLineText, cpCol);
        const actual = scopesAtColumn(lastTargetTokens, highlighter.ir.scopes, utf16Col);
        if (stackMatchesSelector(actual, selector)) {
          passed++;
        } else {
          failures.push({
            assertionLine: i + 1,
            targetLine: lastTargetLine,
            column: cpCol,
            expected: selector,
            actualScopes: actual,
            message: `Line ${lastTargetLine}:${cpCol} expected "${selector}", got "${actual.join(" ")}"`,
          });
        }
        continue;
      }

      // `   ^^^ scope` assertion (Sublime allows optional whitespace between `^` and selector;
      // bare `^^^` with no selector is a no-op assertion line and must not become a target line)
      const caretMatch = /^(\s*)(\^+)\s*([^\s^].*)?$/.exec(rest);
      if (caretMatch) {
        const selector = (caretMatch[3] ?? "").trim();
        if (selector.length === 0) continue;
        const startCpCol = codepointLength(lineText.slice(0, afterCommentIdx + caretMatch[1].length));
        const endCpCol = startCpCol + caretMatch[2].length;

        let allOk = true;
        for (let cpCol = startCpCol; cpCol < endCpCol; cpCol++) {
          const utf16Col = codepointColToUtf16(lastTargetLineText, cpCol);
          const actual = scopesAtColumn(lastTargetTokens, highlighter.ir.scopes, utf16Col);
          if (!stackMatchesSelector(actual, selector)) {
            allOk = false;
            failures.push({
              assertionLine: i + 1,
              targetLine: lastTargetLine,
              column: cpCol,
              expected: selector,
              actualScopes: actual,
              message: `Line ${lastTargetLine}:${cpCol} expected "${selector}", got "${actual.join(" ")}"`,
            });
            break;
          }
        }
        if (allOk) passed++;
        continue;
      }

      // Symbol test assertion lines (`@@@ definition` / `@@@ reference`) are not target lines
      if (/^\s*@+(?:\s+.*)?$/.test(rest)) {
        continue;
      }
    }

    // Non-assertion line becomes the new target for subsequent assertions
    lastTargetLine = i + 1;
    lastTargetLineText = lineText;
    lastTargetTokens = tokens;
  }

  return { passed, failures };
}
