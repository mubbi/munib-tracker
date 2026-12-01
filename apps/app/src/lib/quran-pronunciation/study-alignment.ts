import { alignPracticeWords, type WordAlignment } from "@/lib/quran-companion/align-words";

import { engineWordTexts, withoutOptional } from "./ayah-tokens";
import type { ExpectedAyah } from "./types";

/**
 * Study words (the row on screen) ↔ engine words of an {@link ExpectedAyah}.
 *
 * The model's corpus prepends the basmala to a surah's first ayah (`optional`
 * words); the study row never shows it. Aligning the row against the full engine
 * list let a study word latch onto the basmala's copy of itself — 112:1's
 * "ٱللَّهُ", 110:1's "ٱللَّهِ", 55:1's "ٱلرَّحْمَٰنُ" — and every later word then
 * mapped to the wrong engine word or to none. So the row is aligned against the
 * ayah without its optional words and the indexes are mapped back; optional
 * words stay unmapped.
 */
export function alignStudyToExpected(
  ayahArabic: string,
  studyWords: readonly string[],
  expected: ExpectedAyah,
): WordAlignment {
  const { ayah, original } = withoutOptional(expected);
  const inner = alignPracticeWords(ayahArabic, studyWords, engineWordTexts(ayah));
  const toOriginal = (engine: number[]): number[] =>
    engine.flatMap((e) => {
      const index = original[e];
      return index === undefined ? [] : [index];
    });
  const engineToStudy: number[][] = expected.words.map(() => []);
  inner.engineToStudy.forEach((study, e) => {
    const index = original[e];
    if (index !== undefined) engineToStudy[index] = study;
  });
  return { engineToStudy, studyToEngine: inner.studyToEngine.map(toOriginal) };
}
