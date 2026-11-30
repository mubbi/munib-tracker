/**
 * The hadith scholars build the polar-region estimate on: the long days of the
 * Dajjal, Sahih Muslim, Book of Tribulations (Abd al-Baqi 2937, narrated by
 * al-Nawwas ibn Sam'an). Verified in `docs/proofs/polar-salah-times.md` §1.
 *
 * The hadith is long, so the guide shows the passage that carries the
 * instruction to estimate. That passage is CUT OUT OF THE DATASET TEXT at
 * render time — nothing here is hadith text to display. The constants below are
 * locators only (a few words to find the place in the corpus text).
 */

/** Corpus id (`fawazahmed0/hadith-api`, `hadithnumber` 7373 = `arabicnumber` 2937.01). */
export const POLAR_HADITH_ID = "muslim:7373";
/** The number the hadith is cited by in print (Abd al-Baqi). */
export const POLAR_HADITH_PRINT_NUMBER = "2937";

/** Locators in the corpus text, without vowel marks. Never rendered. */
const ARABIC_PASSAGE_END = "اقدروا له قدره";
const ARABIC_PASSAGE_START = "قلنا يا رسول الله فذلك";
const ENGLISH_PASSAGE_ANCHOR = "make an estimate";

/** Furthest back (in letters) the Arabic passage may start before its end locator. */
const ARABIC_MAX_SPAN = 220;

/** Arabic vowel marks, the dagger alif, tatweel and bidi marks: ignored when locating. */
function isIgnorable(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x064b && code <= 0x065f) ||
    code === 0x0670 ||
    code === 0x0640 ||
    code === 0x200e ||
    code === 0x200f
  );
}

/** `text` without ignorable marks, plus where each kept character sits in `text`. */
function fold(text: string): { folded: string; positions: number[] } {
  let folded = "";
  const positions: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (isIgnorable(char)) continue;
    folded += char;
    positions.push(index);
  }
  return { folded, positions };
}

/**
 * The stretch of the corpus Arabic from the Companions' question to the end of
 * the instruction to estimate, exactly as the dataset has it (vowel marks kept).
 * `null` when the locators are not found — the caller then shows no excerpt.
 */
export function arabicEstimatePassage(arabic: string): string | null {
  const { folded, positions } = fold(arabic);
  const endAt = folded.indexOf(ARABIC_PASSAGE_END);
  if (endAt < 0) return null;
  const startAt = folded.lastIndexOf(ARABIC_PASSAGE_START, endAt);
  if (startAt < 0 || endAt - startAt > ARABIC_MAX_SPAN) return null;

  const from = positions[startAt];
  const lastKept = positions[endAt + ARABIC_PASSAGE_END.length - 1];
  if (from === undefined || lastKept === undefined) return null;
  // Keep the vowel marks that trail the last letter.
  let to = lastKept + 1;
  while (to < arabic.length && isIgnorable(arabic.charAt(to))) to += 1;
  return arabic.slice(from, to).trim();
}

/**
 * The corpus English sentence that holds the instruction to estimate, with the
 * sentence before it (the question), exactly as the dataset has them. `null`
 * when the anchor is not found.
 */
export function englishEstimatePassage(english: string): string | null {
  const text = english.replace(/\s+/g, " ").trim();
  const sentences = text.split(/(?<=[.?!])\s+/);
  const index = sentences.findIndex((sentence) =>
    sentence.toLowerCase().includes(ENGLISH_PASSAGE_ANCHOR),
  );
  const sentence = sentences[index];
  if (sentence === undefined) return null;
  const question = index > 0 ? sentences[index - 1] : undefined;
  return question === undefined ? sentence : `${question} ${sentence}`;
}
