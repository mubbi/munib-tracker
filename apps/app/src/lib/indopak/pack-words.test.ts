import type { PackLayout, PackText } from "@munib-tracker/shared/types";

import { getSurahByNumber } from "@/lib/quran-meta";
import { bundledWordCounts } from "@/lib/quran-notes/mushaf-word-spans";
import { defined } from "@/test-support/assert";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";

import { glyphPageLayout, packLineTokens, packPageWordMap, QCF_BASMALA_GLYPHS } from "./pack-words";

const { text, layout } = buildIndoPakPack();
/** Page 2's lines: banner, basmala, then 2:1–2:2, 2:3, 2:4–2:5. */
const page2 = defined(layout.pages[1], "page 2");

describe("packLineTokens", () => {
  it("maps each word id to its ayah and 0-based word, and marks the end marker", () => {
    const tokens = packLineTokens(text, defined(page2[2], "2:1–2:2 line"));
    expect(tokens.map((t) => [t.text, t.surah, t.ayah, t.word, t.end])).toEqual([
      ["w2_1a", 2, 1, 0, false],
      ["w2_1b", 2, 1, 1, false],
      ["1", 2, 1, null, true],
      ["w2_2a", 2, 2, 0, false],
      ["w2_2b", 2, 2, 1, false],
      ["2", 2, 2, null, true],
    ]);
  });

  it("leaves words outside every ayah (and ids past the text) unmapped", () => {
    // Word 1 belongs to no ayah; id 4 is past the three-word text.
    const loose: PackText = { version: 1, words: ["x", "y", "1"], ayahs: [[1, 1, 2, 2, 3]] };
    const tokens = packLineTokens(loose, { t: "a", w: [1, 4], r: "1:1-1:1" });
    expect(tokens.map((t) => [t.text, t.surah, t.ayah, t.word, t.end])).toEqual([
      ["x", null, null, 0, false],
      ["y", 1, 1, 0, false],
      ["1", 1, 1, null, true],
      ["", null, null, null, false],
    ]);
  });

  it("has no tokens for banners and the basmala", () => {
    expect(packLineTokens(text, defined(page2[0], "banner"))).toEqual([]);
    expect(packLineTokens(text, defined(page2[1], "basmala"))).toEqual([]);
  });
});

describe("packPageWordMap", () => {
  it("keys tokens by line index, skipping banner and basmala lines", () => {
    const map = packPageWordMap(layout, text, 2);
    expect(Object.keys(map.lines).map(Number)).toEqual([2, 3, 4]);
    expect(map.lines[3]?.map((t) => t.text)).toEqual(["w2_3a", "w2_3b", "3"]);
  });

  it("is not word-exact when QUL's word counts differ from the bundled text", () => {
    // The fixture has two words per ayah; the bundled Uthmani Al-Baqarah 2:2 has more.
    expect(packPageWordMap(layout, text, 2).wordExact).toBe(false);
  });

  it("is word-exact when every ayah's QUL word count matches the bundled text", () => {
    const count = defined(bundledWordCounts(1)[1], "1:1 word count");
    const words = [...Array.from({ length: count }, (_, i) => `w${i}`), "1"];
    const exact: PackText = { version: 1, words, ayahs: [[1, 1, 1, count, count + 1]] };
    const page: PackLayout = { ...layout, pages: [[{ t: "a", w: [1, count + 1], r: "1:1-1:1" }]] };
    const map = packPageWordMap(page, exact, 1);
    expect(map.wordExact).toBe(true);
    expect(map.lines[0]).toHaveLength(count + 1);
  });

  it("is empty past the last page", () => {
    expect(packPageWordMap(layout, text, 99)).toEqual({ lines: {}, wordExact: true });
  });
});

describe("glyphPageLayout", () => {
  const glyph = buildIndoPakPack({ id: "madani-v1", script: "qpc-v1" });
  const page = glyphPageLayout(glyph.layout, glyph.text, 2);

  it("turns a pack page into the Madani line model", () => {
    expect(page.page).toBe(2);
    expect(page.lines[0]).toEqual({
      type: "surah_name",
      surah: 2,
      text: getSurahByNumber(2)?.nameArabic,
    });
    expect(page.lines[1]).toEqual({ type: "basmala", glyphs: QCF_BASMALA_GLYPHS });
    expect(page.lines[2]).toEqual({
      type: "text",
      alignment: "justified",
      glyphs: "w2_1a w2_1b 1 w2_2a w2_2b 2",
      verseRange: "2:1-2:2",
    });
  });

  it("has no lines past the last page, and an empty banner for an unknown surah", () => {
    expect(glyphPageLayout(glyph.layout, glyph.text, 99).lines).toEqual([]);
    const odd: PackLayout = { ...glyph.layout, pages: [[{ t: "s", s: 999 }]] };
    expect(glyphPageLayout(odd, glyph.text, 1).lines).toEqual([
      { type: "surah_name", surah: 999, text: "" },
    ]);
  });

  it("keeps centered lines centered", () => {
    const first = glyphPageLayout(glyph.layout, glyph.text, 1);
    expect(first.lines[1]).toMatchObject({ type: "text", alignment: "centered" });
  });
});
