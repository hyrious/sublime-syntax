import { parseSelector, type Highlighter, type Token } from "../src";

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
  return parseSelector(selector).matches(stack);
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

  const headerMatch = /^(.*?)\s*SYNTAX TEST\s+"([^"]+)"/.exec(rawLines[0]);
  if (!headerMatch) {
    throw new Error(`Invalid syntax test header on line 1: ${JSON.stringify(rawLines[0])}`);
  }
  const commentToken = headerMatch[1];

  const linesWithNewline = rawLines.map((lineText, i) =>
    i < rawLines.length - 1 ? lineText + "\n" : lineText,
  );
  const allTokens = highlighter.tokenizeDocument(linesWithNewline);

  let lastTargetLine = 0;
  let lastTargetTokens: Token[] = [];

  let passed = 0;
  const failures: SyntaxTestFailure[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineText = rawLines[i];
    const tokens = allTokens[i];

    if (i === 0) {
      lastTargetLine = 1;
      lastTargetTokens = tokens;
      continue;
    }

    // Check if this line is an assertion line
    const trimmedStart = lineText.trimStart();
    const isCommentLine =
      commentToken.length > 0 && trimmedStart.startsWith(commentToken);

    if (isCommentLine) {
      const afterCommentIdx = lineText.indexOf(commentToken) + commentToken.length;
      const rest = lineText.slice(afterCommentIdx);

      // `<- scope` assertion (starts at column 0)
      const arrowMatch = /^\s*<-+\s+(.+)$/.exec(rest);
      if (arrowMatch) {
        const selector = arrowMatch[1].trim();
        const actual = scopesAtColumn(lastTargetTokens, highlighter.ir.scopes, 0);
        if (stackMatchesSelector(actual, selector)) {
          passed++;
        } else {
          failures.push({
            assertionLine: i + 1,
            targetLine: lastTargetLine,
            column: 0,
            expected: selector,
            actualScopes: actual,
            message: `Line ${lastTargetLine}:0 expected "${selector}", got "${actual.join(" ")}"`,
          });
        }
        continue;
      }

      // `   ^^^ scope` assertion
      const caretMatch = /^(\s*)(\^+)(\s+(.+))?$/.exec(rest);
      if (caretMatch && caretMatch[4]) {
        const startCol = afterCommentIdx + caretMatch[1].length;
        const endCol = startCol + caretMatch[2].length;
        const selector = caretMatch[4].trim();

        let allOk = true;
        for (let col = startCol; col < endCol; col++) {
          const actual = scopesAtColumn(lastTargetTokens, highlighter.ir.scopes, col);
          if (!stackMatchesSelector(actual, selector)) {
            allOk = false;
            failures.push({
              assertionLine: i + 1,
              targetLine: lastTargetLine,
              column: col,
              expected: selector,
              actualScopes: actual,
              message: `Line ${lastTargetLine}:${col} expected "${selector}", got "${actual.join(" ")}"`,
            });
            break;
          }
        }
        if (allOk) passed++;
        continue;
      }
    }

    // Non-assertion line becomes the new target for subsequent assertions
    lastTargetLine = i + 1;
    lastTargetTokens = tokens;
  }

  return { passed, failures };
}
