import type { PackLayout, PackLine, PackText } from "@munib-tracker/shared/types";

import { getSurahByNumber, juzForAyah, type PageListEntry } from "@/lib/quran-meta";

/** Pure helpers over a loaded Indo-Pak pack (page ↔ ayah lookups, line text). */

export type AyahRef = { surah: number; ayah: number };

const order = (ref: AyahRef) => ref.surah * 1000 + ref.ayah;

/** `"2:6"` → `{2, 6}`, or null unless both parts are positive numbers. */
function parseRef(ref: string): AyahRef | null {
  const [surah, ayah] = ref.split(":").map(Number);
  return surah && ayah ? { surah, ayah } : null;
}

/** A text line's range (`"2:6-2:7"`, or `"2:6"` for one ayah) as its first and last ayah. */
function parseRange(range: string): [AyahRef, AyahRef] | null {
  const dash = range.indexOf("-");
  const from = parseRef(dash < 0 ? range : range.slice(0, dash));
  const to = dash < 0 ? from : parseRef(range.slice(dash + 1));
  return from && to ? [from, to] : null;
}

/** `"2:6-2:7"` → `[{2,6}, {2,7}]`; a range crossing a surah end covers both tails. */
export function expandRange(range: string): AyahRef[] {
  const bounds = parseRange(range);
  if (!bounds) return [];
  const [from, to] = bounds;
  const out: AyahRef[] = [];
  for (let surah = from.surah; surah <= to.surah; surah += 1) {
    const start = surah === from.surah ? from.ayah : 1;
    const end = surah === to.surah ? to.ayah : (getSurahByNumber(surah)?.ayahCount ?? start);
    for (let ayah = start; ayah <= end; ayah += 1) out.push({ surah, ayah });
  }
  return out;
}

/** First ayah of a text line's range. */
export function lineStart(line: PackLine): AyahRef | null {
  if (line.t !== "a") return null;
  return expandRange(line.r)[0] ?? null;
}

/** A text line's Arabic: its words (ayah-number markers included, as printed). */
export function lineText(text: PackText, line: PackLine): string {
  if (line.t !== "a") return "";
  return text.words.slice(line.w[0] - 1, line.w[1]).join(" ");
}

/** A text line's words, one entry per printed word (for word-gap justification). */
export function lineWords(text: PackText, line: PackLine): string[] {
  if (line.t !== "a") return [];
  return text.words.slice(line.w[0] - 1, line.w[1]);
}

/** Every ayah that has a word on `page`, in reading order, without repeats. */
export function ayahsOnPage(layout: PackLayout, page: number): AyahRef[] {
  const seen = new Set<number>();
  const out: AyahRef[] = [];
  for (const line of layout.pages[page - 1] ?? []) {
    if (line.t !== "a") continue;
    for (const ref of expandRange(line.r)) {
      if (seen.has(order(ref))) continue;
      seen.add(order(ref));
      out.push(ref);
    }
  }
  return out;
}

/**
 * Page an ayah begins on: the first page with a line holding any of its words, so
 * an ayah that runs over a page break opens where it starts (like the Madani
 * `getPageForAyah`). A ref no line holds gets the last page before it (1 at worst).
 */
export function pageForAyah(layout: PackLayout, surah: number, ayah: number): number {
  const target = surah * 1000 + ayah;
  let found = 1;
  for (const [index, lines] of layout.pages.entries()) {
    for (const line of lines) {
      if (line.t !== "a") continue;
      const bounds = parseRange(line.r);
      if (!bounds) continue;
      if (order(bounds[0]) > target) return found;
      found = index + 1;
      if (order(bounds[1]) >= target) return found;
    }
  }
  return found;
}

/** The ayah a page opens on (its first text line), for last-read and audio. */
export function pageStartAyah(layout: PackLayout, page: number): AyahRef | null {
  const first = layout.pages[page - 1]?.find((line) => line.t === "a");
  return first ? lineStart(first) : null;
}

const ayahIndexCache = new WeakMap<PackText, Map<number, number>>();

/**
 * An ayah's `[surah, ayah, first, last, marker]` word span in a pack text, or
 * `undefined` when the pack doesn't hold it (indexed once per text, not scanned).
 */
export function ayahSpan(
  text: PackText,
  surah: number,
  ayah: number,
): PackText["ayahs"][number] | undefined {
  let index = ayahIndexCache.get(text);
  if (!index) {
    index = new Map(text.ayahs.map(([s, a], i) => [s * 1000 + a, i]));
    ayahIndexCache.set(text, index);
  }
  const at = index.get(surah * 1000 + ayah);
  return at == null ? undefined : text.ayahs[at];
}

/**
 * An ayah's Indo-Pak text without its number marker (readers draw their own),
 * or `undefined` when the pack doesn't hold it.
 */
export function indoPakAyahText(text: PackText, surah: number, ayah: number): string | undefined {
  const row = ayahSpan(text, surah, ayah);
  if (!row) return undefined;
  return text.words.slice(row[2] - 1, row[3]).join(" ");
}

/** The page picker's rows for an Indo-Pak print (page → opening ayah, surah, juz). */
export function indoPakPageList(layout: PackLayout): PageListEntry[] {
  return layout.pages.map((_, index) => {
    const page = index + 1;
    const start = pageStartAyah(layout, page) ?? { surah: 1, ayah: 1 };
    const meta = getSurahByNumber(start.surah);
    return {
      page,
      surah: start.surah,
      ayah: start.ayah,
      surahNameEnglish: meta?.nameEnglish ?? `Surah ${start.surah}`,
      surahNameArabic: meta?.nameArabic ?? "",
      surahNameTransliteration: meta?.nameTransliteration ?? `Surah ${start.surah}`,
      juz: juzForAyah(start.surah, start.ayah),
    };
  });
}
