import {
  getBundledEdition,
  getSurahAyahs,
  getSurahByNumber,
  getTransliteration,
} from "@/lib/quran";

import {
  joinQuranAyahCards,
  joinQuranAyahRange,
  loadQuranAyahCardsRanges,
  loadQuranAyahRange,
} from "./quran-ayah-range";

const quran = { getSurahAyahs, getTransliteration, getBundledEdition, getSurahByNumber };

describe("joinQuranAyahRange", () => {
  it("returns Arabic and transliteration for a single ayah", () => {
    const result = joinQuranAyahRange(quran, 1, 1);
    expect(result.arabic).toContain("بِس");
    expect(result.arabic.length).toBeGreaterThan(10);
    expect(result.transliteration.toLowerCase()).toContain("bismi");
  });

  it("joins a multi-ayah range with spaces", () => {
    const result = joinQuranAyahRange(quran, 1, 1, 2);
    const first = joinQuranAyahRange(quran, 1, 1);
    const second = joinQuranAyahRange(quran, 1, 2);
    expect(result.arabic).toBe(`${first.arabic} ${second.arabic}`);
    expect(result.transliteration).toBe(`${first.transliteration} ${second.transliteration}`);
  });
});

describe("joinQuranAyahCards", () => {
  it("returns one card for Ayat al-Kursi", () => {
    const result = joinQuranAyahCards(quran, 2, 255, 255, "en-pickthall");
    expect(result.surah).toBe(2);
    expect(result.ayahs).toHaveLength(1);
    expect(result.ayahs[0]?.ayah).toBe(255);
    expect(result.ayahs[0]?.arabic.length).toBeGreaterThan(20);
    expect(result.ayahs[0]?.translation.length).toBeGreaterThan(10);
  });

  it("returns two cards for the end of Al-Baqarah", () => {
    const result = joinQuranAyahCards(quran, 2, 285, 286, "en-pickthall");
    expect(result.ayahs.map((a) => a.ayah)).toEqual([285, 286]);
  });

  it("returns full Surah al-Ikhlas ayahs", () => {
    const result = joinQuranAyahCards(quran, 112, 1, 4, "en-pickthall");
    expect(result.ayahs).toHaveLength(4);
    expect(result.nameArabic.length).toBeGreaterThan(0);
  });
});

describe("missing rows and metadata", () => {
  const sparse = {
    getSurahAyahs: () => [{ arabic: "  " }, { arabic: "ب", sajda: true }] as never,
    getTransliteration: () => ({ "1": " ", "2": "ba" }),
    getBundledEdition: () => ({}),
    getSurahByNumber: () => undefined,
  };

  it("skips blank Arabic and transliteration parts", () => {
    expect(joinQuranAyahRange(sparse, 200, 1, 3)).toEqual({ arabic: "ب", transliteration: "ba" });
  });

  it("builds cards with fallbacks when the surah has no metadata", () => {
    const result = joinQuranAyahCards(sparse, 200, 2, 3, "none");
    expect(result).toEqual({
      surah: 200,
      surahName: "Surah 200",
      nameArabic: "",
      nameEnglish: "",
      revelationPlace: undefined,
      ayahCount: 1,
      ayahs: [{ ayah: 2, arabic: "ب", transliteration: "ba", translation: "", sajda: true }],
    });
  });

  it("uses empty strings for an ayah without transliteration", () => {
    const result = joinQuranAyahCards(
      { ...sparse, getTransliteration: () => ({}) },
      200,
      2,
      2,
      "x",
    );
    expect(result.ayahs[0]).toMatchObject({ transliteration: "", translation: "" });
  });
});

describe("lazy loaders", () => {
  it("loadQuranAyahRange joins from the dynamically loaded Qur'an module", async () => {
    await expect(loadQuranAyahRange(1, 1, 2)).resolves.toEqual(joinQuranAyahRange(quran, 1, 1, 2));
    await expect(loadQuranAyahRange(1, 1)).resolves.toEqual(joinQuranAyahRange(quran, 1, 1));
  });

  it("loadQuranAyahCardsRanges returns one payload per range", async () => {
    const ranges = [
      { surah: 113, ayahFrom: 1, ayahTo: 5 },
      { surah: 114, ayahFrom: 1, ayahTo: 6 },
    ];
    const result = await loadQuranAyahCardsRanges(ranges, "en-pickthall");
    expect(result.map((r) => [r.surah, r.ayahs.length])).toEqual([
      [113, 5],
      [114, 6],
    ]);
    expect(result[0]).toEqual(joinQuranAyahCards(quran, 113, 1, 5, "en-pickthall"));
  });
});
