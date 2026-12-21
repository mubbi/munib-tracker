import type {
  MushafLine,
  MushafPageLayout,
  PackLayout,
  PackLine,
  PackText,
} from "@munib-tracker/shared/types";

import { ayahSpan } from "@/lib/indopak/layout";
import { getSurahByNumber } from "@/lib/quran-meta";
import {
  bundledWordCounts,
  type PageWordMap,
  type PageWordToken,
} from "@/lib/quran-notes/mushaf-word-spans";

/** The shared QCF V2 basmala glyphs (drawn with QCF2_BSML in every Madinah print). */
export const QCF_BASMALA_GLYPHS = "ﭑﭒﭓ";

/** Per global word id: its ayah, its 0-based index in the ayah, and whether it is the end marker. */
type WordIndex = {
  surah: Int16Array;
  ayah: Int16Array;
  word: Int16Array;
  end: Uint8Array;
};

const wordIndexCache = new WeakMap<PackText, WordIndex>();

function wordIndex(text: PackText): WordIndex {
  let index = wordIndexCache.get(text);
  if (!index) {
    const size = text.words.length + 1;
    index = {
      surah: new Int16Array(size),
      ayah: new Int16Array(size),
      word: new Int16Array(size),
      end: new Uint8Array(size),
    };
    for (const [surah, ayah, first, last, marker] of text.ayahs) {
      const through = Math.max(last, marker);
      for (let id = first; id <= through; id += 1) {
        index.surah[id] = surah;
        index.ayah[id] = ayah;
        index.word[id] = id - first;
        index.end[id] = id === marker ? 1 : 0;
      }
    }
    wordIndexCache.set(text, index);
  }
  return index;
}

/** A pack text line's tokens, mapped to ayah words exactly (QUL word ids). */
export function packLineTokens(text: PackText, line: PackLine): PageWordToken[] {
  if (line.t !== "a") return [];
  const index = wordIndex(text);
  const out: PageWordToken[] = [];
  for (let id = line.w[0]; id <= line.w[1]; id += 1) {
    const end = index.end[id] === 1;
    out.push({
      text: text.words[id - 1] ?? "",
      surah: index.surah[id] || null,
      ayah: index.ayah[id] || null,
      word: end ? null : (index.word[id] ?? null),
      end,
    });
  }
  return out;
}

/**
 * The page's word map from QUL word ids — exact by construction, so note word
 * spans and the recited-word chip land on the right word. `wordExact` is false
 * when an ayah's QUL word count differs from the bundled text's (notes store
 * indexes into that), so those pages fall back to an ayah tint (D24).
 */
export function packPageWordMap(layout: PackLayout, text: PackText, page: number): PageWordMap {
  const lines: Record<number, PageWordToken[]> = {};
  const wordsPerAyah = new Map<string, number>();
  (layout.pages[page - 1] ?? []).forEach((line, lineIndex) => {
    if (line.t !== "a") return;
    const tokens = packLineTokens(text, line);
    lines[lineIndex] = tokens;
    for (const token of tokens) {
      if (token.end || token.surah == null || token.ayah == null) continue;
      const key = `${token.surah}:${token.ayah}`;
      wordsPerAyah.set(key, (wordsPerAyah.get(key) ?? 0) + 1);
    }
  });
  let wordExact = true;
  for (const key of wordsPerAyah.keys()) {
    const [surah, ayah] = key.split(":").map(Number) as [number, number];
    const span = ayahSpan(text, surah, ayah);
    const qulWords = span ? span[3] - span[2] + 1 : 0;
    if (qulWords !== bundledWordCounts(surah)[ayah]) wordExact = false;
  }
  return { lines, wordExact };
}

/**
 * A glyph-print pack page (QPC V1 / V4) in the shape the Madani renderer draws:
 * one glyph code per word, single-space separated, with each line's ayah range.
 */
export function glyphPageLayout(
  layout: PackLayout,
  text: PackText,
  page: number,
): MushafPageLayout {
  const lines: MushafLine[] = (layout.pages[page - 1] ?? []).map((line) => {
    if (line.t === "s") {
      return {
        type: "surah_name",
        surah: line.s,
        text: getSurahByNumber(line.s)?.nameArabic ?? "",
      };
    }
    if (line.t === "b") return { type: "basmala", glyphs: QCF_BASMALA_GLYPHS };
    return {
      type: "text",
      alignment: line.c === 1 ? "centered" : "justified",
      glyphs: text.words.slice(line.w[0] - 1, line.w[1]).join(" "),
      verseRange: line.r,
    };
  });
  return { page, lines };
}
