// Sublime Text-style fuzzy matching based on fts_fuzzy_match v0.2.0 (Forrest Smith).
// Uses an O(S) subsequence pre-filter followed by O(P * S) iterative DP for exact optimal scoring.

const NEG_INF = -1_000_000_000;
const BASE_SCORE = 100;
const UNMATCHED_LETTER_PENALTY = -1;
const ADJACENCY_BONUS = 15;
const SEPARATOR_BONUS = 30;
const CAMEL_BONUS = 30;
const FIRST_LETTER_BONUS = 15;
const LEADING_LETTER_PENALTY = -5;
const MAX_LEADING_LETTER_PENALTY = -15;

function isUpper(code: number): boolean {
  return 65 <= code && code <= 90;
}

function isLower(code: number): boolean {
  return 97 <= code && code <= 122;
}

function isAlnum(code: number): boolean {
  return (97 <= code && code <= 122) || (65 <= code && code <= 90) || (48 <= code && code <= 57);
}

// Reusable scratch buffers to avoid allocations during symbol search.
let prevRow = new Int32Array(256);
let currRow = new Int32Array(256);
let posBonus = new Int32Array(256);

function ensureCapacity(len: number): void {
  if (len <= prevRow.length) return;
  let size = prevRow.length;
  while (size < len) size *= 2;
  prevRow = new Int32Array(size);
  currRow = new Int32Array(size);
  posBonus = new Int32Array(size);
}

// Fast O(S) subsequence check before running DP.
function hasSubsequence(upperPattern: string, upperStr: string): boolean {
  const pLen = upperPattern.length;
  const sLen = upperStr.length;
  let pi = 0;
  for (let si = 0; si < sLen && pi < pLen; si++) {
    if (upperStr.charCodeAt(si) == upperPattern.charCodeAt(pi)) {
      pi++;
    }
  }
  return pi == pLen;
}

// Compute Sublime-style fuzzy match score. Returns -Infinity if pattern does not match str.
export function fuzzyMatchScore(
  upperPattern: string,
  str: string,
  upperStr: string,
): number {
  const pLen = upperPattern.length;
  const sLen = str.length;
  if (pLen == 0) return BASE_SCORE;
  if (sLen < pLen) return -Infinity;
  if (!hasSubsequence(upperPattern, upperStr)) return -Infinity;

  ensureCapacity(sLen);

  // Precompute per-position camelCase and separator bonuses.
  posBonus[0] = 0;
  for (let j = 1; j < sLen; j++) {
    const cur = str.charCodeAt(j);
    const prev = str.charCodeAt(j - 1);
    let bonus = 0;
    if (isUpper(cur) && isLower(prev)) {
      bonus += CAMEL_BONUS;
    }
    if (isAlnum(cur) && !isAlnum(prev)) {
      bonus += SEPARATOR_BONUS;
    }
    posBonus[j] = bonus;
  }

  // Row 0: match first pattern character at any valid position j.
  const firstCode = upperPattern.charCodeAt(0);
  for (let j = 0; j < sLen; j++) {
    if (upperStr.charCodeAt(j) == firstCode) {
      let s = 0;
      if (j == 0) {
        s += FIRST_LETTER_BONUS;
      } else {
        s += posBonus[j];
        const penalty = LEADING_LETTER_PENALTY * j;
        s += penalty > MAX_LEADING_LETTER_PENALTY ? penalty : MAX_LEADING_LETTER_PENALTY;
      }
      prevRow[j] = s;
    } else {
      prevRow[j] = NEG_INF;
    }
  }

  // Subsequent rows: O(1) transition per cell using running max for non-adjacent jumps.
  for (let p = 1; p < pLen; p++) {
    const pCode = upperPattern.charCodeAt(p);
    let bestNonAdj = NEG_INF;

    for (let j = 0; j < p; j++) {
      currRow[j] = NEG_INF;
    }

    for (let j = p; j < sLen; j++) {
      if (j >= 2 && prevRow[j - 2] > bestNonAdj) {
        bestNonAdj = prevRow[j - 2];
      }

      if (upperStr.charCodeAt(j) == pCode) {
        const bonus = posBonus[j];
        const adj =
          prevRow[j - 1] > NEG_INF ? prevRow[j - 1] + bonus + ADJACENCY_BONUS : NEG_INF;
        const nonAdj = bestNonAdj > NEG_INF ? bestNonAdj + bonus : NEG_INF;
        currRow[j] = adj >= nonAdj ? adj : nonAdj;
      } else {
        currRow[j] = NEG_INF;
      }
    }

    // Swap row buffers without allocation.
    const tmp = prevRow;
    prevRow = currRow;
    currRow = tmp;
  }

  let best = NEG_INF;
  for (let j = pLen - 1; j < sLen; j++) {
    if (prevRow[j] > best) {
      best = prevRow[j];
    }
  }

  if (best <= NEG_INF) return -Infinity;
  return BASE_SCORE + UNMATCHED_LETTER_PENALTY * (sLen - pLen) + best;
}
