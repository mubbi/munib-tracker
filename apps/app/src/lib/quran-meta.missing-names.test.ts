import { getJuzList, getPageList } from "./quran-meta";

// Partial metadata, as an older or truncated meta file would carry it: surah 1 is
// absent and surah 2 has no names.
jest.mock("../../assets/data/quran/meta.json", () => {
  const real = jest.requireActual("../../assets/data/quran/meta.json");
  const dropNames = (surah: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(surah).filter(([key]) => !key.startsWith("name")));
  return {
    ...real,
    surahs: real.surahs
      .filter((s: { number: number }) => s.number !== 1)
      .map((s: { number: number }) => (s.number === 2 ? dropNames(s) : s)),
  };
});

const FALLBACK_1 = {
  surahNameEnglish: "Surah 1",
  surahNameArabic: "",
  surahNameTransliteration: "Surah 1",
};
const FALLBACK_2 = {
  surahNameEnglish: "Surah 2",
  surahNameArabic: "",
  surahNameTransliteration: "Surah 2",
};

describe("surah lists with missing metadata", () => {
  it("falls back to 'Surah N' and an empty Arabic name in the juz list", () => {
    const [juz1, juz2, juz3] = getJuzList();
    expect(juz1).toEqual({ juz: 1, surah: 1, ayah: 1, ...FALLBACK_1 });
    expect(juz2).toMatchObject({ juz: 2, surah: 2, ayah: 142, ...FALLBACK_2 });
    expect(juz3).toMatchObject(FALLBACK_2);
  });

  it("falls back the same way in the page list", () => {
    const [page1, page2] = getPageList();
    expect(page1).toMatchObject({ page: 1, ...FALLBACK_1 });
    expect(page2).toMatchObject({ page: 2, ...FALLBACK_2 });
  });
});
