import type { DuaItem, NameOfAllah } from "@munib-tracker/shared/types";

import {
  __setQuranModuleForTests,
  __setSearchCorporaForTests,
  clearAyahIndex,
  createCustomTasbeehSearch,
  ensureAyahFuse,
  isAyahIndexReady,
  searchAll,
  searchLight,
  searchQuranAyahs,
} from "@/lib/search";
import { buildCustomTasbeeh } from "@/test-support/fixtures/zikr";

/**
 * A cold copy of the search module (the setup file normally injects the test
 * corpora, the Qur'an module and the guide search), so the "not injected"
 * paths run.
 */
jest.mock("@/lib/search", () => jest.requireActual("@/lib/search"));

/** A tiny Qur'an module: only Al-Fatihah 1:1 has a translation; no Arabic or transliteration. */
const mockQuran = {
  getBundledEdition: jest.fn((_edition: string, surah: number) =>
    surah === 1 ? { "1": "In the name of Zelphiran" } : {},
  ),
  getTransliteration: jest.fn(() => ({})),
  getSurahAyahs: jest.fn(() => []),
};
jest.mock("@/lib/quran", () => mockQuran);

const NAME: NameOfAllah = {
  id: "test-name",
  arabic: "الاختبار",
  transliteration: "Zelqorith",
  translation: "The Tester",
};

const DUA = {
  id: "test-dua",
  title: "Vormelith dua",
  arabic: "دعاء",
  transliteration: "",
  translation: "A test dua",
  reference: "Test 1",
  categoryId: "morning",
} as unknown as DuaItem;

describe("ayah index without an injected Qur'an module", () => {
  afterEach(clearAyahIndex);

  it("throws until ensureAyahFuse has built it", () => {
    expect(isAyahIndexReady()).toBe(false);
    expect(() => searchQuranAyahs("mercy")).toThrow(
      "Ayah index not ready — call ensureAyahFuse() first",
    );
  });

  it("ensureAyahFuse imports the Qur'an module and tolerates missing ayah fields", async () => {
    await ensureAyahFuse();
    expect(isAyahIndexReady()).toBe(true);
    expect(mockQuran.getSurahAyahs).toHaveBeenCalled();
    const { results } = searchQuranAyahs("Zelphiran");
    expect(results).toEqual([
      expect.objectContaining({
        key: "quran-ayah:1:1",
        subtitle: "In the name of Zelphiran",
        arabic: "",
      }),
    ]);
    // A second call keeps the built index.
    mockQuran.getSurahAyahs.mockClear();
    await ensureAyahFuse();
    expect(mockQuran.getSurahAyahs).not.toHaveBeenCalled();
  });

  it("an injected Qur'an module builds the index on first search", () => {
    __setQuranModuleForTests(mockQuran as never);
    expect(searchQuranAyahs("Zelphiran").total).toBe(1);
  });
});

describe("partially injected corpora", () => {
  it("keeps the other corpora when only one is replaced", () => {
    __setSearchCorporaForTests({ names: [NAME] });
    __setSearchCorporaForTests({ duas: [DUA] });
    const groups = searchLight("Zelqorith");
    const name = groups.find((g) => g.category === "name")?.results[0];
    // No `meaning` ⇒ the translation is the subtitle; the badge counts the injected list.
    expect(name).toMatchObject({ title: "Zelqorith", subtitle: "The Tester", badge: "1/99" });
    expect(searchLight("Vormelith").find((g) => g.category === "dua")?.results[0]?.key).toBe(
      "dua:test-dua",
    );
  });
});

describe("searchAll without guide search or matching ayahs", () => {
  beforeAll(() => {
    __setQuranModuleForTests(mockQuran as never);
    __setSearchCorporaForTests({ duas: [DUA] });
  });
  afterAll(clearAyahIndex);

  it("returns the light groups only", () => {
    const groups = searchAll("Vormelith");
    expect(groups.map((g) => g.category)).toEqual(["dua"]);
    expect(groups.some((g) => g.category === "learn")).toBe(false);
  });

  it("returns nothing for an empty query", () => {
    expect(searchAll("  ")).toEqual([]);
  });
});

describe("createCustomTasbeehSearch", () => {
  it("finds custom counters by title or description", () => {
    const items = [
      buildCustomTasbeeh({ id: "a", title: "Morning glorification" }),
      buildCustomTasbeeh({ id: "b", title: "Evening", description: "Quvelaris counter" }),
    ];
    const index = createCustomTasbeehSearch(items);
    expect(index.search("glorification").map((c) => c.id)).toEqual(["a"]);
    expect(index.search("Quvelaris").map((c) => c.id)).toEqual(["b"]);
  });
});
