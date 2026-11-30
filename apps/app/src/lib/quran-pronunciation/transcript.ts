import { matchFold, type PieceIndex } from "./ayah-tokens";
import type { ExpectedWord, LogprobMatrix } from "./types";

/**
 * What the model heard, as words (NF-3.24 live tracking). Pure; the only
 * runtime import is the same Arabic folding the lattice uses.
 *
 * The greedy CTC path (best class per frame, repeats collapsed, blanks and
 * harakat fillers dropped) is spelled out with the pinned vocab and split at the
 * `▁` word marks. It is ONLY used to find how far through the ayah the reciter
 * is (the live cursor, "stopped early", "nothing of this ayah was heard") — never
 * to judge a word. Word states always come from the forced alignment + GOP
 * (`assess.ts`) with the calibrated thresholds.
 *
 * Matching follows `@tilawa/core`'s own tracker (`wordsMatch` in
 * `dist/tracker.js`, 0.4.0): words of ≤ 2 letters must be equal, longer ones
 * need a Levenshtein ratio ≥ 0.7 (`(|a|+|b| − distance) / (|a|+|b|)`, the
 * `ratio()` of `dist/levenshtein.js`). Unlike Tilawa's 5-word lookahead we align
 * the whole ayah at once (a monotone LCS), so a skipped word in the middle never
 * hides the words after it.
 */

export type HeardWord = {
  /** Folded match text (same folding as the lattice). */
  text: string;
  /** First / last frame of the word's pieces (inclusive). */
  startFrame: number;
  endFrame: number;
};

const pieceTexts = new WeakMap<PieceIndex, Map<number, string>>();

function textsOf(index: PieceIndex): Map<number, string> {
  let map = pieceTexts.get(index);
  if (!map) {
    map = new Map(index.pieces);
    pieceTexts.set(index, map);
  }
  return map;
}

/** Greedy CTC transcript of a take, word by word with frames. */
export function greedyWords(matrix: LogprobMatrix, index: PieceIndex): HeardWord[] {
  const { logprobs, timeSteps: T, vocabSize: V } = matrix;
  // A matrix shorter than its shape is a programming error — never an empty "heard nothing".
  if (logprobs.length < T * V) {
    throw new RangeError("greedyWords: logprob matrix is shorter than timeSteps × vocabSize");
  }
  const texts = textsOf(index);
  const words: HeardWord[] = [];
  let open: HeardWord | null = null;
  let prev = -1;
  for (let t = 0; t < T; t++) {
    const o = t * V;
    let best = 0;
    let bestValue = logprobs[o];
    if (bestValue === undefined) throw new RangeError("greedyWords: empty vocabulary");
    for (let v = 1; v < V; v++) {
      const x = logprobs[o + v];
      if (x !== undefined && x > bestValue) {
        bestValue = x;
        best = v;
      }
    }
    if (best === prev) {
      if (open && best !== index.blankId) open.endFrame = t;
      continue;
    }
    prev = best;
    const text = texts.get(best);
    // Blank, a harakat / alif filler, or <unk>: nothing to spell.
    if (!text) continue;
    const parts = text.split(" ");
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) {
        // A space with nothing after it yet (the piece's `▁`): the open word is over.
        if (i > 0 || parts.length > 1) open = null;
        continue;
      }
      // A space (the piece's `▁`) or no open word: this part starts a new word.
      if (i > 0 || !open) {
        open = { text: "", startFrame: t, endFrame: t };
        words.push(open);
      }
      open.text += parts[i];
      open.endFrame = t;
    }
  }
  return words.filter((w) => w.text.length > 0);
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  // One row per letter of `a`; each cell needs the cell above (`up`), above-left
  // (`diag`) and to its left (`left`), carried as locals while walking the row above.
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let left = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    left = i;
    let diag = i - 1;
    for (const [j, up] of prev.entries()) {
      if (j === 0) continue;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      left = Math.min(up + 1, left + 1, diag + cost);
      cur.push(left);
      diag = up;
    }
    prev = cur;
  }
  // The last cell of the last row.
  return left;
}

/** `@tilawa/core` `wordsMatch` (threshold 0.7, exact for ≤ 2 letters). */
export function wordsMatch(heard: string, expected: string, threshold = 0.7): boolean {
  if (heard === expected) return true;
  if (heard.length <= 2 || expected.length <= 2) return false;
  const sum = heard.length + expected.length;
  return (sum - editDistance(heard, expected)) / sum >= threshold;
}

export type WordMatch = {
  /** For each expected word, the heard word matched to it (−1 = none). */
  heardFor: number[];
  /** Expected words reached: last matched expected index + 1 (0 = none). */
  reached: number;
  /** Heard words after the last matched one (the reciter kept going). */
  heardAfter: number;
};

/** Monotone best matching of heard words onto the ayah's words (LCS with fuzzy equality). */
export function matchHeardWords(
  heard: readonly HeardWord[],
  expected: readonly ExpectedWord[],
): WordMatch {
  const n = heard.length;
  const m = expected.length;
  const folded = expected.map((w) => matchFold(w.text).replace(/\s+/g, ""));
  const heardFor = new Array<number>(m).fill(-1);
  if (!n || !m) return { heardFor, reached: 0, heardAfter: n };
  // dp[i][j] = best matches using heard[0..i) and expected[0..j).
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  /** dp[i][j]; every (i ≤ n, j ≤ m) cell exists, so a miss is a programming error. */
  const cell = (i: number, j: number): number => {
    const v = dp[i]?.[j];
    if (v === undefined) throw new RangeError(`matchHeardWords: dp[${i}][${j}] out of range`);
    return v;
  };
  for (const [h, word] of heard.entries()) {
    const up = dp[h];
    const row = dp[h + 1];
    if (up === undefined || row === undefined) throw new RangeError("matchHeardWords: dp row");
    // dp[i][0] = dp[i − 1][0] = 0; `left` / `aboveLeft` carry the previous column.
    let left = 0;
    let aboveLeft = 0;
    for (const [k, target] of folded.entries()) {
      const above = up[k + 1];
      if (above === undefined) throw new RangeError("matchHeardWords: dp column");
      const diag = wordsMatch(word.text, target) ? aboveLeft + 1 : -1;
      left = Math.max(above, left, diag);
      row[k + 1] = left;
      aboveLeft = above;
    }
  }
  let i = n;
  let j = m;
  let lastHeard = -1;
  while (i > 0 && j > 0) {
    const word = heard[i - 1];
    const target = folded[j - 1];
    if (word === undefined || target === undefined) {
      throw new RangeError("matchHeardWords: backtrace left the word lists");
    }
    if (wordsMatch(word.text, target) && cell(i, j) === cell(i - 1, j - 1) + 1) {
      heardFor[j - 1] = i - 1;
      if (lastHeard < 0) lastHeard = i - 1;
      i -= 1;
      j -= 1;
    } else if (cell(i - 1, j) >= cell(i, j - 1)) i -= 1;
    else j -= 1;
  }
  let reached = 0;
  for (let k = m - 1; k >= 0; k--) {
    const h = heardFor[k];
    if (h !== undefined && h >= 0) {
      reached = k + 1;
      break;
    }
  }
  return { heardFor, reached, heardAfter: lastHeard < 0 ? n : n - 1 - lastHeard };
}
