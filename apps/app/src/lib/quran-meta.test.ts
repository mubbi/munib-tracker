import { describe, expect, it } from "@jest/globals";

import {
  getBundledEditions,
  getEditionById,
  getJuzList,
  getPageForAyah,
  getPageList,
  getPageStarts,
  getSurahByNumber,
  getSurahMeta,
  juzForAyah,
  pageToStartAyah,
  pos,
  SAJDA_AYAHS,
} from "./quran-meta";

describe("quran-meta surah helpers", () => {
  it("returns 114 surahs from meta", () => {
    expect(getSurahMeta()).toHaveLength(114);
  });

  it("looks up Al-Fatihah by number", () => {
    const surah = getSurahByNumber(1);
    expect(surah?.nameTransliteration).toBe("Al-Fatihah");
    expect(surah?.ayahCount).toBe(7);
  });

  it("returns undefined for invalid surah numbers", () => {
    expect(getSurahByNumber(0)).toBeUndefined();
    expect(getSurahByNumber(115)).toBeUndefined();
  });
});

describe("juzForAyah", () => {
  it("returns juz 1 for the opening ayah", () => {
    expect(juzForAyah(1, 1)).toBe(1);
  });

  it("returns juz 2 for Al-Baqarah 142", () => {
    expect(juzForAyah(2, 142)).toBe(2);
  });
});

describe("pos", () => {
  it("encodes surah and ayah into a sortable integer", () => {
    expect(pos(2, 255)).toBe(2255);
    expect(pos(112, 1)).toBe(112001);
  });
});

describe("getPageForAyah", () => {
  it("returns mushaf page for Ayat al-Kursi", () => {
    const page = getPageForAyah(2, 255);
    expect(page).toBeGreaterThan(0);
    expect(page).toBeLessThanOrEqual(604);
  });
});

describe("SAJDA_AYAHS", () => {
  it("includes all fifteen prostration ayahs", () => {
    expect(SAJDA_AYAHS.size).toBe(15);
    expect(SAJDA_AYAHS.has(pos(96, 19))).toBe(true);
    expect(SAJDA_AYAHS.has(pos(1, 1))).toBe(false);
  });
});

describe("editions and page / juz lists", () => {
  it("lists the bundled editions", () => {
    expect(getBundledEditions().map((e) => e.id)).toEqual(
      expect.arrayContaining(["en-transliteration", "en-pickthall"]),
    );
  });

  it("maps a page to its first ayah", () => {
    expect(pageToStartAyah(3)).toEqual({ page: 3, surah: 2, ayah: 6 });
    expect(pageToStartAyah(605)).toBeUndefined();
  });

  it("finds a bundled edition by id", () => {
    expect(getEditionById("en-pickthall")).toMatchObject({ kind: "translation", language: "en" });
    expect(getEditionById("nope")).toBeUndefined();
  });

  it("lists the first ayah of all 604 pages", () => {
    const starts = getPageStarts();
    expect(starts).toHaveLength(604);
    expect(starts[1]).toEqual({ page: 2, surah: 2, ayah: 1 });
  });

  it("labels each page with its surah names and juz", () => {
    const pages = getPageList();
    expect(pages[0]).toEqual({
      page: 1,
      surah: 1,
      ayah: 1,
      surahNameEnglish: "The Opener",
      surahNameArabic: "الفاتحة",
      surahNameTransliteration: "Al-Fatihah",
      juz: 1,
    });
    expect(pages.at(-1)?.juz).toBe(30);
  });

  it("lists the 30 juz with their opening surah", () => {
    const juz = getJuzList();
    expect(juz).toHaveLength(30);
    expect(juz[1]).toMatchObject({
      juz: 2,
      surah: 2,
      ayah: 142,
      surahNameTransliteration: "Al-Baqarah",
    });
  });
});
