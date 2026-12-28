import type { QuranEdition } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";
import { REMOTE_EDITIONS } from "@/api/quran-remote";
import { useSurahEditions } from "@/components/quran/surah-reader/use-surah-editions";
import { resolveQuranEditionId } from "@/lib/translation-locale";

/** Live list the hook (and `quran-surah-reader`) read; tests may splice it. */
const mockTranslations: QuranEdition[] = [];
jest.mock("@/lib/quran-translation-options", () => ({
  get ALL_QURAN_TRANSLATIONS() {
    return mockTranslations;
  },
}));

const mockEditionsById: Record<string, Partial<QuranEdition>> = {};
const mockGetBundledEdition = jest.fn((id: string, surah: number) => ({ "1": `${id}:${surah}` }));
jest.mock("@/lib/quran", () => ({
  getBundledEdition: (id: string, surah: number) => mockGetBundledEdition(id, surah),
  getEditionById: (id: string) => mockEditionsById[id],
}));

type Query = {
  data: Record<string, string> | undefined;
  isPending: boolean;
  isError: boolean;
  refetch: jest.Mock;
};
const query = (overrides: Partial<Query> = {}): Query => ({
  data: undefined,
  isPending: false,
  isError: false,
  refetch: jest.fn(async () => {}),
  ...overrides,
});
const mockRemoteQueries: Record<string, Query> = {};
const mockUseRemoteEditionSurah = jest.fn((id: string | null, _surah: number) =>
  id ? (mockRemoteQueries[id] ?? query()) : query(),
);
type TafsirQuery = Omit<Query, "data"> & {
  data: { editionId: string; ayahs: Record<string, string> } | undefined;
};
const tafsirQuery = (overrides: Partial<TafsirQuery> = {}): TafsirQuery => ({
  ...query(),
  data: undefined,
  ...overrides,
});
const IBN_KATHIR_AYAHS = {
  editionId: "en-tafisr-ibn-kathir",
  ayahs: { "1": "commentary" },
};
let mockTafsirQuery = tafsirQuery();
const mockUseTafsirSurah = jest.fn((_id: string | null, _surah: number) => mockTafsirQuery);
jest.mock("@/hooks/use-quran", () => ({
  useRemoteEditionSurah: (id: string | null, surah: number) => mockUseRemoteEditionSurah(id, surah),
  useTafsirSurah: (id: string | null, surah: number) => mockUseTafsirSurah(id, surah),
}));

const actualTranslations: QuranEdition[] = jest.requireActual(
  "@/lib/quran-translation-options",
).ALL_QURAN_TRANSLATIONS;

const PICKTHALL = "en-pickthall";
const BUNDLED = actualTranslations.filter((e) => e.bundled && e.id !== PICKTHALL);
const BUNDLED_A = BUNDLED[0].id;
const BUNDLED_B = PICKTHALL;
const REMOTE_RTL = REMOTE_EDITIONS.find((e) => e.kind === "translation" && e.direction === "rtl");
const REMOTE_LTR = REMOTE_EDITIONS.find((e) => e.kind === "translation" && e.direction === "ltr");
if (!REMOTE_RTL || !REMOTE_LTR) throw new Error("fixture editions missing");

type Props = Parameters<typeof useSurahEditions>[0];

async function setup(overrides: Partial<Props> = {}, prefs: Partial<Props["prefs"]> = {}) {
  const props: Props = {
    surahNumber: 2,
    hasSurah: true,
    translationLocale: "en",
    appLocale: "en",
    ...overrides,
    prefs: {
      preferredTranslationIds: [BUNDLED_A],
      secondaryTranslationId: undefined,
      preferredTafsirId: "",
      ...prefs,
    },
  };
  return renderHook(() => useSurahEditions(props));
}

describe("useSurahEditions", () => {
  beforeEach(() => {
    mockTranslations.splice(0, mockTranslations.length, ...actualTranslations);
    for (const key of Object.keys(mockEditionsById)) delete mockEditionsById[key];
    for (const key of Object.keys(mockRemoteQueries)) delete mockRemoteQueries[key];
    mockTafsirQuery = tafsirQuery();
    mockGetBundledEdition.mockClear();
    mockUseRemoteEditionSurah.mockClear();
    mockUseTafsirSurah.mockClear();
  });

  describe("primary translation", () => {
    it("shows a bundled edition with its own direction", async () => {
      mockEditionsById[BUNDLED_A] = { direction: "rtl" };
      const { result } = await setup();
      expect(result.current.knownEdition).toBe(BUNDLED_A);
      expect(result.current.selectedEdition.id).toBe(BUNDLED_A);
      expect(result.current.translation).toEqual({ "1": `${BUNDLED_A}:2` });
      expect(result.current.translationLoading).toBe(false);
      expect(result.current.usingFallback).toBe(false);
      expect(result.current.translationDir).toBe("rtl");
      expect(mockUseRemoteEditionSurah).toHaveBeenCalledWith(null, 2);
    });

    it("defaults the direction to ltr for an edition with no metadata", async () => {
      const { result } = await setup();
      expect(result.current.translationDir).toBe("ltr");
    });

    it("uses the locale default when nothing is preferred", async () => {
      const { result } = await setup({}, { preferredTranslationIds: [] });
      expect(result.current.knownEdition).toBe(PICKTHALL);
    });

    it("is empty without a surah", async () => {
      const { result } = await setup({ hasSurah: false });
      expect(result.current.translation).toEqual({});
      expect(mockGetBundledEdition).not.toHaveBeenCalled();
    });

    it("shows remote data once loaded, with the remote edition's direction", async () => {
      mockRemoteQueries[REMOTE_RTL.id] = query({ data: { "1": "remote text" } });
      const { result } = await setup({}, { preferredTranslationIds: [REMOTE_RTL.id] });
      expect(mockUseRemoteEditionSurah).toHaveBeenCalledWith(REMOTE_RTL.id, 2);
      expect(result.current.translation).toEqual({ "1": "remote text" });
      expect(result.current.usingFallback).toBe(false);
      expect(result.current.translationDir).toBe("rtl");
    });

    it("shows the bundled English stand-in while the remote edition loads", async () => {
      mockRemoteQueries[REMOTE_LTR.id] = query({ isPending: true });
      const { result } = await setup({}, { preferredTranslationIds: [REMOTE_LTR.id] });
      expect(result.current.translation).toEqual({ "1": `${PICKTHALL}:2` });
      expect(result.current.translationLoading).toBe(true);
      expect(result.current.usingFallback).toBe(false);
      expect(result.current.translationDir).toBe("ltr");
    });

    it("flags the fallback (ltr) when the remote edition failed", async () => {
      mockRemoteQueries[REMOTE_RTL.id] = query({ data: { "1": "  " } });
      const { result } = await setup({}, { preferredTranslationIds: [REMOTE_RTL.id] });
      expect(result.current.translation).toEqual({ "1": `${PICKTHALL}:2` });
      expect(result.current.usingFallback).toBe(true);
      expect(result.current.translationDir).toBe("ltr");
    });

    it("does not fetch a remote edition before the surah exists", async () => {
      await setup({ hasSurah: false }, { preferredTranslationIds: [REMOTE_RTL.id] });
      expect(mockUseRemoteEditionSurah).toHaveBeenNthCalledWith(1, null, 2);
    });

    it("retryTranslation refetches the primary edition", async () => {
      const remote = query({ isError: true });
      mockRemoteQueries[REMOTE_LTR.id] = remote;
      const { result } = await setup({}, { preferredTranslationIds: [REMOTE_LTR.id] });
      await act(async () => result.current.retryTranslation());
      expect(remote.refetch).toHaveBeenCalledTimes(1);
    });

    it("falls back to the bundled English edition, then the first edition", async () => {
      // The locale default is no longer listed (e.g. removed from the registry).
      const urDefault = resolveQuranEditionId({ translationLocale: "ur", locale: "en" });
      expect(urDefault).not.toBe(PICKTHALL);
      mockTranslations.splice(
        mockTranslations.findIndex((e) => e.id === urDefault),
        1,
      );
      const { result } = await setup({ translationLocale: "ur" }, { preferredTranslationIds: [] });
      expect(result.current.knownEdition).toBe(urDefault);
      expect(result.current.selectedEdition.id).toBe(PICKTHALL);

      mockTranslations.splice(
        mockTranslations.findIndex((e) => e.id === PICKTHALL),
        1,
      );
      const second = await setup({ translationLocale: "ur" }, { preferredTranslationIds: [] });
      expect(second.result.current.selectedEdition).toBe(mockTranslations[0]);
    });
  });

  describe("second translation", () => {
    it("is absent without a (distinct, known) secondary preference", async () => {
      const { result } = await setup({}, { secondaryTranslationId: BUNDLED_A });
      expect(result.current.secondaryId).toBe(BUNDLED_A);
      expect(result.current.secondTranslation).toBeUndefined();
      expect(result.current.secondaryDir).toBe("ltr");
      expect(result.current.secondaryEdition?.id).toBe(BUNDLED_A);
    });

    it("shows a bundled secondary edition", async () => {
      mockEditionsById[BUNDLED_B] = { direction: "rtl" };
      const { result } = await setup({}, { secondaryTranslationId: BUNDLED_B });
      expect(result.current.secondTranslation).toEqual({ "1": `${BUNDLED_B}:2` });
      expect(result.current.secondaryDir).toBe("rtl");
    });

    it("is empty for a secondary edition without a surah", async () => {
      const { result } = await setup({ hasSurah: false }, { secondaryTranslationId: BUNDLED_B });
      expect(result.current.secondTranslation).toEqual({});
    });

    it("shows remote secondary data once ready", async () => {
      mockRemoteQueries[REMOTE_RTL.id] = query({ data: { "1": "second" } });
      const { result } = await setup({}, { secondaryTranslationId: REMOTE_RTL.id });
      expect(mockUseRemoteEditionSurah).toHaveBeenCalledWith(REMOTE_RTL.id, 2);
      expect(result.current.secondTranslation).toEqual({ "1": "second" });
      expect(result.current.secondaryDir).toBe("rtl");
    });

    it("shows the English stand-in until the remote secondary loads", async () => {
      mockRemoteQueries[REMOTE_LTR.id] = query({ isPending: true });
      const { result } = await setup({}, { secondaryTranslationId: REMOTE_LTR.id });
      expect(result.current.secondTranslation).toEqual({ "1": `${PICKTHALL}:2` });
    });

    it("does not fetch a remote secondary before the surah exists", async () => {
      await setup({ hasSurah: false }, { secondaryTranslationId: REMOTE_LTR.id });
      expect(mockUseRemoteEditionSurah).not.toHaveBeenCalledWith(REMOTE_LTR.id, 2);
    });
  });

  describe("tafsir", () => {
    it("is off when the preference is cleared", async () => {
      const { result } = await setup({ translationLocale: "en" }, { preferredTafsirId: "" });
      expect(result.current.activeTafsirId).toBeUndefined();
      expect(result.current.tafsirEdition).toBeUndefined();
      expect(result.current.tafsirLoading).toBe(false);
      expect(result.current.tafsirOffline).toBe(false);
      expect(mockUseTafsirSurah).toHaveBeenCalledWith(null, 2);
    });

    it("loads the locale default tafsir", async () => {
      mockTafsirQuery = tafsirQuery({ isPending: true });
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.activeTafsirId).toBe("en-tafisr-ibn-kathir");
      expect(result.current.tafsirEdition?.id).toBe("en-tafisr-ibn-kathir");
      expect(result.current.tafsirLoading).toBe(true);
      expect(result.current.tafsirOffline).toBe(false);
      expect(result.current.tafsirMap).toBeUndefined();
    });

    it("exposes the tafsir map once loaded", async () => {
      mockTafsirQuery = tafsirQuery({ data: IBN_KATHIR_AYAHS });
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.tafsirMap).toEqual({ "1": "commentary" });
      expect(result.current.tafsirOffline).toBe(false);
    });

    it("credits the edition that stands in for the chosen one", async () => {
      mockTafsirQuery = tafsirQuery({
        data: { editionId: "en-al-jalalayn", ayahs: { "1": "commentary" } },
      });
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.tafsirEdition?.id).toBe("en-tafisr-ibn-kathir");
      expect(result.current.shownTafsirEdition?.id).toBe("en-al-jalalayn");
    });

    it("keeps a stale map visible after a failed refetch", async () => {
      mockTafsirQuery = tafsirQuery({ data: IBN_KATHIR_AYAHS, isError: true });
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.tafsirOffline).toBe(false);
    });

    it("reports offline after a failed load and retries on demand", async () => {
      mockTafsirQuery = tafsirQuery({ isError: true });
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.tafsirOffline).toBe(true);
      await act(async () => result.current.retryTafsir());
      expect(mockTafsirQuery.refetch).toHaveBeenCalledTimes(1);
    });

    it("is idle (not offline) when the tafsir query has not failed", async () => {
      const { result } = await setup({}, { preferredTafsirId: undefined });
      expect(result.current.tafsirLoading).toBe(false);
      expect(result.current.tafsirOffline).toBe(false);
    });
  });
});
