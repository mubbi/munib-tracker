/**
 * Typed confirmations (`ConfirmDialog` `confirmWord`). Two ways to compare:
 *
 * - `exact` (default): trimmed, case-sensitive — the account-deletion "DELETE" (D-UX6).
 * - `loose`: for words people type on their own keyboard, such as a member's
 *   name. Trimmed, case-insensitive and Unicode-normalised (NFKC), so these
 *   don't block a match:
 *   - inner spaces typed more than once;
 *   - accents (`Aïsha` = `Aisha`) and Arabic harakat / tatweel;
 *   - zero-width joiners (Persian / Urdu ZWNJ);
 *   - Arabic, Persian and Urdu letter forms keyboards produce differently
 *     (ي / ی / ى, ك / ک, ه / ہ / ە / ة, the hamza-alef forms, ؤ, ئ).
 *
 *   `ئ` and `ؤ` fold to their base letters, as the app's search `normalize()` does.
 *
 *   Other scripts' vowel signs (Devanagari, Bengali…) are letters there and are kept.
 */
export type ConfirmWordMatch = "exact" | "loose";

/** Latin combining diacritics after NFD (U+0300–U+036F). */
const LATIN_MARKS = /[̀-ͯ]/g;
/** Arabic harakat, annotation signs, superscript alef, Qur'anic marks, tatweel. */
const ARABIC_MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;
/** Zero-width space / non-joiner / joiner, word joiner, BOM. */
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

function foldArabicLetters(text: string): string {
  return (
    text
      .replace(/[آأإٱ]/g, "ا")
      .replace(/[ىیئ]/g, "ي")
      .replace(/ک/g, "ك")
      // Not Urdu do-chashmi ھ: it is its own letter there (بھ ≠ بہ).
      .replace(/[ةہە]/g, "ه")
      .replace(/ؤ/g, "و")
  );
}

/** The `loose` form of `text` (see the module comment). */
export function foldConfirmWord(text: string): string {
  return foldArabicLetters(
    text
      .normalize("NFKC")
      .normalize("NFD")
      .replace(LATIN_MARKS, "")
      .replace(ARABIC_MARKS, "")
      .replace(ZERO_WIDTH, ""),
  )
    .normalize("NFC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether `typed` confirms `word` under `mode`. In `loose` mode an empty word never matches. */
export function confirmWordMatches(
  typed: string,
  word: string,
  mode: ConfirmWordMatch = "exact",
): boolean {
  // Unchanged behaviour of the original `confirmWord` check.
  if (mode === "exact") return typed.trim() === word;
  const target = foldConfirmWord(word);
  return target !== "" && foldConfirmWord(typed) === target;
}
