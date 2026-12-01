import type { WordVerdictKind } from "../types";

/**
 * What the Zipformer tracker made of each word, turned into the four things the
 * app tells a learner (measured 2026-12-01 on reference recitation with words
 * cut out, swapped for another ayah's word, or left unsaid):
 *
 * - `ok` → heard.
 * - `unsure` with fewer sounds heard than expected (`heardRatio` < 1) → heard.
 *   That is what stopping on a word sounds like (waqf drops the ending): on
 *   correct recitation nearly every "unsure" was an ayah's last word.
 * - `unsure` with as many or more sounds than expected → not sure (the sounds
 *   were there but differed).
 * - `wrong` → said differently; `skipped` → not said.
 *
 * Result on 392 correctly recited words: 388 heard, 3 not sure, 1 wrong. On the
 * mistake clips: 42 of 42 cut-out words and 38 of 42 swapped words were no
 * longer "heard". The engine cannot reliably tell a skipped word from a wrong
 * one (about half the cut-out words came back `wrong`), so the app's wording for
 * both stays "try again" / "missed" — never a ruling.
 *
 * `@tilawa/core`'s own `word_progress` lists `ok` and `unsure` together as
 * matched, which showed swapped words as heard.
 */

/** The fields of `@tilawa/core`'s `WordVerdict` this module reads. */
export type EngineVerdict = {
  surah: number;
  ayah: number;
  /** Word index inside the ayah. */
  word: number;
  state: "ok" | "unsure" | "wrong" | "skipped" | "pending" | (string & {});
  heardRatio: number;
};

export function classifyVerdict(verdict: EngineVerdict): WordVerdictKind | null {
  switch (verdict.state) {
    case "ok":
      return "heard";
    case "unsure":
      return verdict.heardRatio < 1 ? "heard" : "unsure";
    case "wrong":
      return "wrong";
    case "skipped":
      return "skipped";
    default:
      return null;
  }
}

/**
 * Verdict per engine word of `surah:ayah`. `before` leaves out the word the
 * reciter is on and everything after it (those are not finished yet).
 */
export function ayahVerdicts(
  verdicts: readonly EngineVerdict[],
  surah: number,
  ayah: number,
  before = Number.POSITIVE_INFINITY,
): Map<number, WordVerdictKind> {
  const out = new Map<number, WordVerdictKind>();
  for (const verdict of verdicts) {
    if (verdict.surah !== surah || verdict.ayah !== ayah || verdict.word >= before) continue;
    const kind = classifyVerdict(verdict);
    if (kind) out.set(verdict.word, kind);
  }
  return out;
}
