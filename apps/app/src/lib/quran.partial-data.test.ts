import { getAyahsOnPage, getSurahAyahs } from "./quran";

// Tiny, deliberately incomplete bundled corpora (the generated loaders are real
// data in every other suite): surah 1 has one Arabic line and two page entries,
// and surah 200 exists only in the loaders, not in the surah metadata.
jest.mock("./quran-loader", () => ({
  arabicLoaders: {
    1: () => ({ "1": "بسم" }),
    2: () => ({}),
    200: () => ({ "1": "أ", "2": "ب" }),
  },
  transliterationLoaders: {},
  ayahMetaLoaders: {
    1: () => ({ "1": { page: 1, hizb: 1 }, "2": { page: 5, hizb: 2 } }),
    2: () => ({}),
    200: () => ({}),
  },
  mushafPageLoaders: {},
  translationLoaders: {},
}));

describe("getSurahAyahs with incomplete bundled data", () => {
  it("fills missing Arabic with an empty string and missing page metadata with page 1", () => {
    const ayahs = getSurahAyahs(1);
    expect(ayahs).toHaveLength(7);
    expect(ayahs[0]).toMatchObject({ arabic: "بسم", page: 1, hizb: 1, global: 1 });
    expect(ayahs[1]).toMatchObject({ arabic: "", page: 5, hizb: 2 });
    expect(ayahs[6]).toMatchObject({ arabic: "", page: 1, hizb: 1 });
  });

  it("counts a surah without metadata from its Arabic lines, numbered from zero offset", () => {
    expect(getSurahAyahs(200).map((a) => [a.ayah, a.global, a.arabic])).toEqual([
      [1, 1, "أ"],
      [2, 2, "ب"],
    ]);
  });
});

describe("getAyahsOnPage with inconsistent page metadata", () => {
  it("stops at the first ayah printed on a later page", () => {
    expect(getAyahsOnPage(1).map((a) => `${a.surah}:${a.ayah}`)).toEqual(["1:1"]);
  });

  it("skips ayahs whose metadata places them on an earlier page", () => {
    // Page 2 opens at 2:1, but every surah-2 ayah here falls back to page 1.
    expect(getAyahsOnPage(2)).toEqual([]);
  });
});
