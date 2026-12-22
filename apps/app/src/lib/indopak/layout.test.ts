import type { PackLayout } from "@munib-tracker/shared/types";

import {
  ayahSpan,
  ayahsOnPage,
  expandRange,
  indoPakAyahText,
  indoPakPageList,
  lineStart,
  lineText,
  lineWords,
  pageForAyah,
  pageStartAyah,
} from "@/lib/indopak/layout";
import { buildIndoPakPack } from "@/test-support/fixtures/quran";

const { text, layout } = buildIndoPakPack();
const pageTwoLine = (index: number) => layout.pages[1]?.[index] ?? { t: "b" as const };

describe("Indo-Pak layout helpers", () => {
  it("expands a line's ayah range, across a surah end too", () => {
    expect(expandRange("2:1-2:3")).toEqual([
      { surah: 2, ayah: 1 },
      { surah: 2, ayah: 2 },
      { surah: 2, ayah: 3 },
    ]);
    expect(expandRange("1:7-2:1")).toEqual([
      { surah: 1, ayah: 7 },
      { surah: 2, ayah: 1 },
    ]);
    expect(expandRange("2:4")).toEqual([{ surah: 2, ayah: 4 }]);
  });

  it.each(["nonsense", "", "0:1", "2:x", "2:1-", "2:1-nope", "2:1-2"])(
    "reads the malformed range %j as no ayahs",
    (range) => {
      expect(expandRange(range)).toEqual([]);
    },
  );

  it("walks a surah with no metadata as its first ayah only", () => {
    // 115 is past the last surah: no ayah count to run to.
    expect(expandRange("114:6-116:1")).toEqual([
      { surah: 114, ayah: 6 },
      { surah: 115, ayah: 1 },
      { surah: 116, ayah: 1 },
    ]);
  });

  it("starts a text line at its first ayah; banners, basmalas and bad ranges have none", () => {
    expect(lineStart(pageTwoLine(4))).toEqual({ surah: 2, ayah: 4 });
    expect(lineStart(pageTwoLine(0))).toBeNull();
    expect(lineStart({ t: "a", w: [1, 2], r: "bad" })).toBeNull();
  });

  it("prints a line's words with the ayah-number markers, as the mushaf does", () => {
    expect(lineText(text, pageTwoLine(2))).toBe("w2_1a w2_1b 1 w2_2a w2_2b 2");
    expect(lineWords(text, pageTwoLine(3))).toEqual(["w2_3a", "w2_3b", "3"]);
    expect(lineText(text, pageTwoLine(1))).toBe("");
    expect(lineWords(text, pageTwoLine(0))).toEqual([]);
  });

  it("gives an ayah's text without its number marker", () => {
    expect(indoPakAyahText(text, 2, 4)).toBe("w2_4a w2_4b");
    expect(indoPakAyahText(text, 3, 1)).toBeUndefined();
  });

  it("finds the page holding an ayah, and the ayah a page opens on", () => {
    expect(pageForAyah(layout, 1, 7)).toBe(1);
    expect(pageForAyah(layout, 2, 5)).toBe(2);
    expect(pageStartAyah(layout, 2)).toEqual({ surah: 2, ayah: 1 });
    expect(pageStartAyah(layout, 9)).toBeNull();
  });

  it("opens an ayah that runs over a page break on the page where it begins", () => {
    // 2:2 starts on the last line of page 1 and ends on the first line of page 2.
    const broken: PackLayout = {
      ...layout,
      pages: [
        [{ t: "a", w: [1, 4], r: "2:1-2:2" }],
        [
          { t: "a", w: [5, 7], r: "2:2-2:3" },
          { t: "a", w: [8, 9], r: "2:4-2:4" },
        ],
      ],
    };
    expect(pageForAyah(broken, 2, 2)).toBe(1);
    expect(pageForAyah(broken, 2, 3)).toBe(2);
    expect(pageForAyah(broken, 2, 4)).toBe(2);
    // A ref no line holds lands on the last page before it.
    expect(pageForAyah(broken, 2, 99)).toBe(2);
    expect(pageForAyah(broken, 1, 1)).toBe(1);
    // Both pages list 2:2: its words are on each.
    expect(ayahsOnPage(broken, 1).map((ref) => ref.ayah)).toEqual([1, 2]);
    expect(ayahsOnPage(broken, 2).map((ref) => ref.ayah)).toEqual([2, 3, 4]);
  });

  it("lists an ayah that runs over a line break once", () => {
    const wrapped: PackLayout = {
      ...layout,
      pages: [
        [
          { t: "a", w: [1, 4], r: "2:1-2:2" },
          { t: "a", w: [5, 7], r: "2:2-2:3" },
        ],
      ],
    };
    expect(ayahsOnPage(wrapped, 1).map((ref) => ref.ayah)).toEqual([1, 2, 3]);
  });

  it("skips banners and lines with a malformed range when finding an ayah's page", () => {
    const odd: PackLayout = {
      ...layout,
      pages: [
        [{ t: "s", s: 2 }, { t: "b" }, { t: "a", w: [1, 2], r: "??" }],
        [{ t: "a", w: [3, 4], r: "2:1-2:3" }],
      ],
    };
    expect(pageForAyah(odd, 2, 2)).toBe(2);
  });

  it("finds an ayah's word span by index", () => {
    expect(ayahSpan(text, 2, 4)).toEqual(text.ayahs[10]);
    expect(ayahSpan(text, 114, 6)).toBeUndefined();
  });

  it("lists each ayah on a page once, in reading order", () => {
    expect(ayahsOnPage(layout, 2).map((ref) => `${ref.surah}:${ref.ayah}`)).toEqual([
      "2:1",
      "2:2",
      "2:3",
      "2:4",
      "2:5",
    ]);
    expect(ayahsOnPage(layout, 9)).toEqual([]);
  });

  it("builds the page picker rows from the print's own pages", () => {
    const [first, second] = indoPakPageList(layout);
    expect(first).toMatchObject({ page: 1, surah: 1, ayah: 1, juz: 1 });
    expect(second).toMatchObject({
      page: 2,
      surah: 2,
      ayah: 1,
      surahNameTransliteration: expect.any(String),
    });
  });

  it("opens a page with no text line on 1:1, and names an unknown surah by number", () => {
    const odd: PackLayout = {
      ...layout,
      pages: [[{ t: "s", s: 1 }], [{ t: "a", w: [1, 2], r: "200:1-200:1" }]],
    };
    const [banner, unknown] = indoPakPageList(odd);
    expect(banner).toMatchObject({ page: 1, surah: 1, ayah: 1 });
    expect(unknown).toMatchObject({
      page: 2,
      surah: 200,
      ayah: 1,
      surahNameEnglish: "Surah 200",
      surahNameArabic: "",
      surahNameTransliteration: "Surah 200",
    });
  });
});
