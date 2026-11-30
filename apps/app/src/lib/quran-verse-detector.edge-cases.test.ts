import {
  detectQuranVerses,
  detectVerseInputLang,
  segmentHighlightedText,
} from "@/lib/quran-verse-detector";

/**
 * A tiny fake Qur'an corpus, reached through the detector's own dynamic
 * `import("@/lib/quran")` (no test injection), plus a scripted fuzzy search.
 */
const mockTranslations: Record<number, Record<string, string>> = {
  2: {
    "1": "be steadfast in patience and prayer always",
    "2": "seek help through patience and prayer",
    "3": "short",
  },
  3: { "1": "patience and prayer" },
};
const mockTransliterations: Record<number, Record<string, string>> = {
  2: { "1": "wastaeenoo bissabri wassalati" },
};
const mockArabic: Record<number, { arabic: string }[]> = {
  2: [{ arabic: "الحمد لله رب العالمين" }],
};

jest.mock("@/lib/quran", () => ({
  getSurahAyahs: (surah: number) => mockArabic[surah] ?? [],
  getBundledEdition: (_edition: string, surah: number) => mockTranslations[surah] ?? {},
  getTransliteration: (surah: number) => mockTransliterations[surah] ?? {},
}));

type FuzzyResult = { params?: Record<string, string>; arabic?: string; subtitle?: string };
let mockFuzzyResults: FuzzyResult[] = [];
const mockSearchQuranAyahs = jest.fn((_query: string, _limit: number) => ({
  results: mockFuzzyResults,
}));
const mockEnsureAyahFuse = jest.fn(async () => {});

jest.mock("@/lib/search", () => {
  const fuse = jest.requireActual("@/lib/search-fuse");
  return {
    normalize: fuse.normalize,
    tokenize: fuse.tokenize,
    ensureAyahFuse: () => mockEnsureAyahFuse(),
    searchQuranAyahs: (query: string, limit: number) => mockSearchQuranAyahs(query, limit),
  };
});

beforeEach(() => {
  mockFuzzyResults = [];
  mockSearchQuranAyahs.mockClear();
  mockEnsureAyahFuse.mockClear();
});

describe("detectVerseInputLang", () => {
  it("falls back to English when there are no letters", () => {
    expect(detectVerseInputLang("123 456")).toBe("en");
  });
});

describe("detectQuranVerses (fake corpus)", () => {
  it("resolves 'Surah N Ayah M' references, with empty text for missing data", async () => {
    const hits = await detectQuranVerses("Surah 2 Ayah 255");
    expect(hits).toEqual([
      expect.objectContaining({
        surah: 2,
        ayah: 255,
        matchKind: "reference",
        arabic: "",
        translation: "",
        transliteration: "",
      }),
    ]);
    expect(mockSearchQuranAyahs).not.toHaveBeenCalled();
  });

  it.each(["2:999", "surah 2 ayah 999"])(
    "treats the out-of-range reference %s as free text",
    async (input) => {
      await expect(detectQuranVerses(input)).resolves.toEqual([]);
      expect(mockEnsureAyahFuse).toHaveBeenCalled();
      expect(mockSearchQuranAyahs).toHaveBeenCalledWith(input, 8);
    },
  );

  it("returns nothing for punctuation-only input", async () => {
    await expect(detectQuranVerses("!!!")).resolves.toEqual([]);
    expect(mockSearchQuranAyahs).toHaveBeenCalledWith("!!!", 8);
  });

  it("ranks exact, trailing and inner English substring hits", async () => {
    const hits = await detectQuranVerses("patience and prayer", { lang: "en" });
    expect(hits.map((h) => [`${h.surah}:${h.ayah}`, h.matchKind])).toEqual([
      ["3:1", "substring"],
      ["2:2", "substring"],
      ["2:1", "substring"],
    ]);
    expect(hits[0].confidence).toBe(1);
    expect(hits[1].confidence).toBe(0.96);
    expect(hits[2].confidence).toBeGreaterThan(0.88);
    expect(hits[2].confidence).toBeLessThan(0.95);
    expect(hits[2]).toMatchObject({
      arabic: "الحمد لله رب العالمين",
      transliteration: "wastaeenoo bissabri wassalati",
    });
    // 3:1 has no Arabic / transliteration in the fake corpus.
    expect(hits[0]).toMatchObject({ arabic: "", transliteration: "" });
  });

  it("matches Arabic snippets against the Arabic text only", async () => {
    const hits = await detectQuranVerses("الحمد لله", { lang: "ar" });
    expect(hits).toEqual([
      expect.objectContaining({ surah: 2, ayah: 1, matchKind: "substring", confidence: 0.98 }),
    ]);
  });

  it("adds fuzzy hits below substring hits, skipping invalid ayahs", async () => {
    mockFuzzyResults = [
      { params: { surah: "2", ayah: "1" }, arabic: "dup", subtitle: "dup" },
      { params: { surah: "999", ayah: "1" } },
      { params: { surah: "2", ayah: "255" }, arabic: "kursi-ar", subtitle: "kursi-en" },
      { params: { surah: "1", ayah: "1" } },
      {},
    ];
    const hits = await detectQuranVerses("patience and prayer", { lang: "en" });
    expect(hits.map((h) => `${h.surah}:${h.ayah}`)).toEqual(["3:1", "2:2", "2:1", "2:255", "1:1"]);
    // The duplicate 2:1 keeps its substring hit.
    expect(hits[2].matchKind).toBe("substring");
    expect(hits[3]).toMatchObject({
      matchKind: "fuzzy",
      arabic: "kursi-ar",
      translation: "kursi-en",
      transliteration: "",
      popularName: "Ayat al-Kursi",
    });
    expect(hits[4]).toMatchObject({
      matchKind: "fuzzy",
      arabic: "",
      translation: "",
      popularName: "Al-Fatihah",
    });
  });

  it("fills a fuzzy hit's transliteration from the corpus", async () => {
    mockFuzzyResults = [{ params: { surah: "2", ayah: "1" } }];
    const hits = await detectQuranVerses("zzzz yyyy qqqq", { lang: "en" });
    expect(hits).toEqual([
      expect.objectContaining({
        surah: 2,
        ayah: 1,
        matchKind: "fuzzy",
        transliteration: "wastaeenoo bissabri wassalati",
      }),
    ]);
  });

  it("stops at the limit", async () => {
    const hits = await detectQuranVerses("patience and prayer", { lang: "en", limit: 2 });
    expect(hits.map((h) => `${h.surah}:${h.ayah}`)).toEqual(["3:1", "2:2"]);
    expect(mockSearchQuranAyahs).toHaveBeenCalledWith("patience and prayer", 2);
  });
});

describe("segmentHighlightedText edge cases", () => {
  it("returns no segments for empty text", () => {
    expect(segmentHighlightedText("", "query")).toEqual([]);
  });

  it.each([
    ["a blank query", "hello world", "   "],
    ["a punctuation-only query", "hello world", "!!!"],
    ["punctuation-only text", "!!!", "hello"],
  ])("leaves the text unmatched for %s", (_label, text, query) => {
    expect(segmentHighlightedText(text, query)).toEqual([{ text, matched: false, start: 0 }]);
  });

  it("highlights a one-word phrase that ends the text", () => {
    expect(segmentHighlightedText("the Alive, the Eternal", "eternal")).toEqual([
      { text: "the Alive, the ", matched: false, start: 0 },
      { text: "Eternal", matched: true, start: 15 },
    ]);
  });
});
