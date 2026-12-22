import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";

import QuranSearchScreen from "@/app/quran/search";
import QuranVerseDetectorScreen from "@/app/verse-detector";
import {
  defaultFindAyahLang,
  FindAyahNoResults,
  FindAyahResultCard,
  FindAyahScreen,
} from "@/components/quran/find-ayah-screen";
import { ReadingTypographyProvider } from "@/components/reading-typography-context";
import type { UseSpeechToTextOptions } from "@/hooks/use-speech-to-text";
import i18n from "@/i18n";
import type { VerseDetectionHit } from "@/lib/quran-verse-detector";
import { deferred } from "@/test-support/async";
import {
  mockRouter,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { setPlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/quran-verse-detector", () => ({
  ...jest.requireActual("@/lib/quran-verse-detector"),
  detectQuranVerses: jest.fn(async () => []),
}));
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock("@/hooks/use-speech-to-text", () => ({
  useSpeechToText: (options: UseSpeechToTextOptions) => {
    mockSttOptions = options;
    return mockStt;
  },
}));
jest.mock("@/hooks/use-recite-to-find", () => ({
  useReciteToFindAvailability: () => ({ available: mockReciteAvailable }),
}));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: () => ({
    share: mockShare,
    isSharing: () => false,
    isGesturePending: (key: string) => key === mockPendingKey,
    SnapshotHost: null,
  }),
}));
jest.mock("@/lib/navigation", () => ({
  ...jest.requireActual("@/lib/navigation"),
  goBackOrReplace: (...args: unknown[]) => mockGoBack(...args),
}));
jest.mock("@/components/quran/recite-to-find-panel", () => {
  const { createElement } = require("react") as typeof import("react");
  const { Text } = require("react-native") as typeof import("react-native");
  return {
    ReciteToFindPanel: ({ twoPane }: { twoPane?: boolean }) =>
      createElement(Text, null, `recite-panel:${twoPane ? "wide" : "narrow"}`),
  };
});
jest.mock("@/components/quran/roots/root-search-panel", () => {
  const { createElement } = require("react") as typeof import("react");
  const { Text } = require("react-native") as typeof import("react-native");
  return {
    RootSearchPanel: (props: { initialQuery: string; onSearchText: (text: string) => void }) => {
      mockRootProps = props;
      return createElement(Text, null, `root-panel:${props.initialQuery}`);
    },
  };
});

const mockStt = {
  available: false,
  listening: false,
  level: { value: 0 },
  start: jest.fn(async () => undefined),
  stop: jest.fn(),
  abort: jest.fn(),
};
let mockSttOptions: UseSpeechToTextOptions | null = null;
let mockReciteAvailable = false;
let mockPendingKey: string | null = null;
let mockRootProps: { initialQuery: string; onSearchText: (text: string) => void } | null = null;
const mockShare = jest.fn(async () => undefined);
const mockGoBack = jest.fn();

const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars);

const HIT: VerseDetectionHit = {
  surah: 2,
  ayah: 255,
  surahName: "Al-Baqarah",
  surahNameEnglish: "The Cow",
  arabic: "ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ ٱلْحَىُّ ٱلْقَيُّومُ",
  translation: "Allah — there is no deity except Him, the Ever-Living",
  transliteration: "",
  confidence: 0.9,
  matchKind: "alias",
  query: "Allah",
  popularName: "Ayat al-Kursi",
};

/**
 * Waits that sit behind the screen's real-timer pipeline — the 300 ms typing
 * debounce, then the idle-callback lookup. `waitFor`'s 1 s default left ~700 ms
 * of headroom, which a loaded CI runner overran; 5 s still fails fast on a bug.
 */
const LOOKUP_WAIT = { timeout: 5_000 };

beforeEach(() => {
  resetExpoRouterMock();
});

describe("Find an ayah — one screen, two routes (C-08)", () => {
  it("renders the same FindAyahScreen from /quran/search and /verse-detector", () => {
    const search = QuranSearchScreen() as ReactElement<{ entry: string }>;
    const detector = QuranVerseDetectorScreen() as ReactElement<{ entry: string }>;
    expect(search.type).toBe(FindAyahScreen);
    expect(detector.type).toBe(FindAyahScreen);
    expect(search.props.entry).toBe("search");
    expect(detector.props.entry).toBe("detector");
  });
});

describe("Find an ayah — one tuning for both entries (P5-30)", () => {
  const { detectQuranVerses } = jest.requireMock("@/lib/quran-verse-detector") as {
    detectQuranVerses: jest.Mock;
  };

  it.each([
    ["search", "quran.searchPlaceholder", false],
    ["detector", "quran.detector.textPlaceholder", true],
  ] as const)(
    "%s: same debounce and result cap (multi-line paste box only on the detector)",
    async (entry, key, multiline) => {
      jest.useFakeTimers();
      try {
        detectQuranVerses.mockClear();
        await renderWithTheme(<FindAyahScreen entry={entry} />);
        const field = screen.getByPlaceholderText(t(key));
        expect(Boolean(field.props.multiline)).toBe(multiline);
        await fireEvent.changeText(field, "ab");
        await act(async () => {
          jest.advanceTimersByTime(299);
        });
        expect(detectQuranVerses).not.toHaveBeenCalled();
        await act(async () => {
          jest.advanceTimersByTime(1);
          jest.runOnlyPendingTimers();
        });
        expect(detectQuranVerses).toHaveBeenCalledWith(
          "ab",
          expect.objectContaining({ limit: 20 }),
        );
      } finally {
        jest.useRealTimers();
      }
    },
  );
});

describe("Verse detector paste box", () => {
  const { detectQuranVerses } = jest.requireMock("@/lib/quran-verse-detector") as {
    detectQuranVerses: jest.Mock;
  };
  const actual = jest.requireActual("@/lib/quran-verse-detector") as {
    detectQuranVerses: (...args: unknown[]) => Promise<VerseDetectionHit[]>;
  };

  it("is a labelled multi-line field and a pasted multi-line passage still finds the ayah", async () => {
    detectQuranVerses.mockClear();
    detectQuranVerses.mockImplementation((...args: unknown[]) => actual.detectQuranVerses(...args));
    try {
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      const field = screen.getByLabelText(t("quran.detector.textLabel"));
      expect(field.props.multiline).toBe(true);
      await fireEvent.changeText(
        field,
        "Allah! There is no deity save Him,\nthe Alive, the Eternal",
      );
      await waitFor(() => expect(detectQuranVerses).toHaveBeenCalled(), LOOKUP_WAIT);
      const [query] = detectQuranVerses.mock.calls.at(-1) as [string];
      expect(query).toContain("\n");
      // The real detector is still running: await it in act so the screen's
      // result render (and its cards' mount effects) settle inside the scope.
      const hits = await act(
        async () => (await detectQuranVerses.mock.results.at(-1)?.value) as VerseDetectionHit[],
      );
      expect(hits[0]).toEqual(expect.objectContaining({ surah: 2, ayah: 255 }));
    } finally {
      detectQuranVerses.mockImplementation(async () => []);
    }
  });
});

describe("defaultFindAyahLang (G-10)", () => {
  it("starts on the reader's translation language when it is indexed", () => {
    expect(defaultFindAyahLang({ translationLocale: "en", locale: "ar" })).toBe("en");
    expect(defaultFindAyahLang({ translationLocale: "ar", locale: "en" })).toBe("ar");
  });

  it("starts an Arabic-script reader (Urdu has no index yet) on the Arabic index", () => {
    expect(defaultFindAyahLang({ translationLocale: "ur", locale: "ur" })).toBe("ar");
    expect(defaultFindAyahLang({ translationLocale: "fa", locale: "en" })).toBe("ar");
  });

  it("falls back to English for other languages", () => {
    expect(defaultFindAyahLang({ translationLocale: "fr", locale: "fr" })).toBe("en");
    expect(defaultFindAyahLang({ translationLocale: null, locale: undefined })).toBe("en");
  });
});

describe("FindAyahResultCard (G-09)", () => {
  it("opens the ayah when the body (not just the header) is pressed", async () => {
    const onOpen = jest.fn();
    await renderWithTheme(
      <ReadingTypographyProvider surface="quran">
        <FindAyahResultCard hit={HIT} onOpen={onOpen} onShare={jest.fn()} />
      </ReadingTypographyProvider>,
    );
    await fireEvent.press(screen.getByText(HIT.translation));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("keeps share a sibling of the open target and tags the Arabic as ar", async () => {
    const onOpen = jest.fn();
    const onShare = jest.fn();
    await renderWithTheme(
      <ReadingTypographyProvider surface="quran">
        <FindAyahResultCard hit={HIT} detailed featured onOpen={onOpen} onShare={onShare} />
      </ReadingTypographyProvider>,
    );
    await fireEvent.press(screen.getByLabelText(t("quran.shareAyah")));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    const arabic = screen.getByText(HIT.arabic);
    expect(arabic.props.accessibilityLanguage).toBe("ar");
  });
});

describe("FindAyahNoResults (C-36)", () => {
  it("offers search everywhere and example queries", async () => {
    const onExample = jest.fn();
    await renderWithTheme(<FindAyahNoResults query="zzq" onExample={onExample} />);
    await fireEvent.press(screen.getByText(t("quran.find.searchEverywhere")));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/search", params: { q: "zzq" } });
    await fireEvent.press(screen.getByText(t("quran.detector.exampleKursi")));
    expect(onExample).toHaveBeenCalledWith("kursi");
  });
});

describe("Find an ayah — failed lookups", () => {
  const { detectQuranVerses } = jest.requireMock("@/lib/quran-verse-detector") as {
    detectQuranVerses: jest.Mock;
  };

  it.each([
    ["search", "quran.searchPlaceholder"],
    ["detector", "quran.detector.textPlaceholder"],
  ] as const)(
    "%s: shows a retry (never 'no results') and re-runs the lookup",
    async (entry, key) => {
      detectQuranVerses.mockReset();
      detectQuranVerses
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValue([HIT]);
      try {
        await renderWithTheme(<FindAyahScreen entry={entry} />);
        await fireEvent.changeText(screen.getByPlaceholderText(t(key)), "kursi");

        expect(
          await screen.findByText(t("uiFeedback.needsInternet"), {}, LOOKUP_WAIT),
        ).toBeTruthy();
        expect(screen.queryByText(t("quran.noResults"))).toBeNull();

        await fireEvent.press(screen.getByText(t("common.tryAgain")));
        await waitFor(() => expect(detectQuranVerses).toHaveBeenCalledTimes(2), LOOKUP_WAIT);
        await waitFor(
          () => expect(screen.queryByText(t("uiFeedback.needsInternet"))).toBeNull(),
          LOOKUP_WAIT,
        );
        expect(detectQuranVerses.mock.calls[1][0]).toBe("kursi");
      } finally {
        detectQuranVerses.mockReset();
        detectQuranVerses.mockImplementation(async () => []);
      }
    },
  );
});

// ── Modes, dictation, results and layouts ───────────────────────────────────

const HIT_2: VerseDetectionHit = {
  surah: 112,
  ayah: 1,
  surahName: "Al-Ikhlas",
  surahNameEnglish: "Sincerity",
  arabic: "",
  translation: "Say, He is Allah, the One",
  transliteration: "Qul huwa Allahu ahad",
  confidence: 0.5,
  matchKind: "fuzzy",
  query: "Allah",
};

const HIT_3: VerseDetectionHit = { ...HIT_2, ayah: 2, translation: "Allah, the Eternal Refuge" };

const detector = () =>
  (jest.requireMock("@/lib/quran-verse-detector") as { detectQuranVerses: jest.Mock })
    .detectQuranVerses;

function resetFindMocks() {
  mockStt.available = false;
  mockStt.listening = false;
  mockSttOptions = null;
  mockReciteAvailable = false;
  mockPendingKey = null;
  mockRootProps = null;
  mockShare.mockClear();
  mockStt.start.mockClear();
  mockStt.stop.mockClear();
  mockStt.abort.mockClear();
  mockGoBack.mockClear();
  resetToastMock();
  resetMockWindowSize();
  setMockSearchParams({});
  detector().mockReset();
  detector().mockImplementation(async () => []);
}

/** Types a query and waits for the (real-timer) debounce + idle lookup to finish. */
async function search(placeholderKey: string, query: string) {
  await fireEvent.changeText(screen.getByPlaceholderText(t(placeholderKey)), query);
  await waitFor(
    () => expect(detector()).toHaveBeenCalledWith(query.trim(), expect.anything()),
    LOOKUP_WAIT,
  );
  await waitFor(
    () => expect(screen.queryByLabelText(t("quran.searching"))).toBeNull(),
    LOOKUP_WAIT,
  );
}

const SEARCH_PLACEHOLDER = "quran.searchPlaceholder";
const DETECTOR_PLACEHOLDER = "quran.detector.textPlaceholder";

describe("Find an ayah — Qur'an search entry", () => {
  beforeEach(resetFindMocks);
  afterEach(resetPreferences);

  it.each([
    ["permission", "warning", "search.stt.permissionDenied"],
    ["noSpeech", "info", "search.stt.couldNotHear"],
    ["unavailable", "warning", "search.stt.unavailable"],
    ["failed", "error", "search.stt.errorGeneric"],
  ] as const)("a %s dictation error shows a %s toast", async (kind, level, key) => {
    await renderWithTheme(<FindAyahScreen entry="search" />);
    await act(async () => mockSttOptions?.onError?.(kind as never));
    expect(mockToast[level]).toHaveBeenCalledWith(t(key));
  });

  it("dictates in the chosen language and stops when listening", async () => {
    mockStt.available = true;
    const view = await renderWithTheme(<FindAyahScreen entry="search" />);
    await fireEvent.press(screen.getByLabelText(t("quran.detector.dictate")));
    expect(mockStt.start).toHaveBeenCalledWith("quran-search", "", "other");

    await fireEvent.press(screen.getByText(t("quran.detector.langArabic")));
    expect(screen.getByPlaceholderText(t("quran.searchPlaceholderArabic"))).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(t("quran.detector.dictate")));
    expect(mockStt.start).toHaveBeenLastCalledWith("quran-search", "", "arabic");

    mockStt.listening = true;
    await view.rerender(<FindAyahScreen entry="search" />);
    const mic = await screen.findByLabelText(t("quran.detector.stopDictate"));
    expect(mic.props.accessibilityHint).toBe(t("quran.detector.listening"));
    expect(screen.getAllByText(t("quran.detector.listening")).length).toBeGreaterThan(0);
    await fireEvent.press(mic);
    expect(mockStt.stop).toHaveBeenCalledTimes(1);
  });

  it("aborts dictation when the user types, switches language or mode", async () => {
    mockStt.available = true;
    mockStt.listening = true;
    await renderWithTheme(<FindAyahScreen entry="search" />);
    await fireEvent.changeText(screen.getByPlaceholderText(t(SEARCH_PLACEHOLDER)), "a");
    await fireEvent.press(screen.getByText(t("quran.detector.langArabic")));
    await fireEvent.press(screen.getByText(t("quranRoots.mode.root")));
    expect(mockStt.abort).toHaveBeenCalledTimes(3);
  });

  it("never offers dictation on TV", async () => {
    mockStt.available = true;
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<FindAyahScreen entry="search" />);
      expect(screen.queryByLabelText(t("quran.detector.dictate"))).toBeNull();
    } finally {
      restore();
    }
  });

  it.each(["search", "detector"] as const)(
    "%s dictates in English when i18n has no language yet",
    async (entry) => {
      const restore = jest.replaceProperty(i18n, "language", undefined as never);
      try {
        await renderWithTheme(<FindAyahScreen entry={entry} />);
        expect(mockSttOptions?.uiLocale).toBe("en");
      } finally {
        restore.restore();
      }
    },
  );

  it("falls back to the i18n language for the default index without a saved locale", async () => {
    await setPreferences({ translationLocale: "fr", locale: "" as never });
    const restore = jest.replaceProperty(i18n, "language", "ur");
    try {
      await renderWithTheme(<FindAyahScreen entry="search" />);
      expect(screen.getByPlaceholderText(t("quran.searchPlaceholderArabic"))).toBeTruthy();
    } finally {
      restore.restore();
    }
  });

  it("opens the Recite tab where the listener runs, beside the field on wide screens", async () => {
    mockReciteAvailable = true;
    setMockWindowSize(1200);
    await renderWithTheme(<FindAyahScreen entry="search" />);
    await fireEvent.press(screen.getByText(t("reciteToFind.mode.recite")));
    expect(screen.getByText("recite-panel:wide")).toBeTruthy();
  });

  it("deep-links to Recite, falling back to Text where the listener can't run", async () => {
    setMockSearchParams({ mode: "recite" });
    await renderWithTheme(<FindAyahScreen entry="search" />);
    expect(screen.queryByText(t("reciteToFind.mode.recite"))).toBeNull();
    expect(screen.getByPlaceholderText(t(SEARCH_PLACEHOLDER))).toBeTruthy();
  });

  it("deep-links to Recite where available (narrow layout)", async () => {
    mockReciteAvailable = true;
    setMockSearchParams({ mode: "recite" });
    await renderWithTheme(<FindAyahScreen entry="search" />);
    expect(screen.getByText("recite-panel:narrow")).toBeTruthy();
  });

  it("deep-links to root search with its query and hands a root's text back to Text", async () => {
    setMockSearchParams({ mode: "root", q: "رحم" });
    await renderWithTheme(<FindAyahScreen entry="search" />);
    expect(screen.getByText("root-panel:رحم")).toBeTruthy();
    await act(async () => mockRootProps?.onSearchText("رحمة"));
    const field = screen.getByPlaceholderText(t("quran.searchPlaceholderArabic"));
    expect(field.props.value).toBe("رحمة");
  });

  it("opens root search without a query from the switch or a bare deep link", async () => {
    setMockSearchParams({ mode: "root" });
    const view = await renderWithTheme(<FindAyahScreen entry="search" />);
    expect(screen.getByText("root-panel:")).toBeTruthy();
    await view.unmount();
    setMockSearchParams({});
    await renderWithTheme(<FindAyahScreen entry="search" />);
    await fireEvent.press(screen.getByText(t("quranRoots.mode.root")));
    expect(screen.getByText("root-panel:")).toBeTruthy();
  });

  it("lists results that open in the reader and share with their own key", async () => {
    detector().mockResolvedValue([HIT, HIT_2]);
    mockPendingKey = "2:255";
    await renderWithTheme(<FindAyahScreen entry="search" />);
    await search(SEARCH_PLACEHOLDER, "allah");
    expect(screen.getByText(t("quran.resultsCount", { count: 2 }))).toBeTruthy();

    await fireEvent.press(screen.getByText(HIT_2.translation));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "112", ayah: "1" },
    });
    // The pending share asks for a tap; the other result offers a plain share.
    await fireEvent.press(screen.getByLabelText(t("share.tapToShare")));
    expect(mockShare).toHaveBeenCalledWith(expect.objectContaining({ shareKey: "2:255" }));
    expect(screen.getByLabelText(t("quran.shareAyah"))).toBeTruthy();
  });

  it("shows TV results in one column without share", async () => {
    detector().mockResolvedValue([HIT]);
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<FindAyahScreen entry="search" />);
      await search(SEARCH_PLACEHOLDER, "kursi");
      expect(screen.getByText(HIT.translation)).toBeTruthy();
      expect(screen.queryByLabelText(t("quran.shareAyah"))).toBeNull();
    } finally {
      restore();
    }
  });

  it.each([true, false])(
    "runs an example from the no-results state (dictating: %s)",
    async (listening) => {
      mockStt.available = true;
      await renderWithTheme(<FindAyahScreen entry="search" />);
      await search(SEARCH_PLACEHOLDER, "zzq");
      expect(screen.getByText(t("quran.find.noResultsTitle"))).toBeTruthy();
      mockStt.listening = listening;
      await fireEvent.press(screen.getByText(t("quran.detector.exampleFatiha")));
      expect(mockStt.abort).toHaveBeenCalledTimes(listening ? 1 : 0);
      await waitFor(
        () =>
          expect(detector()).toHaveBeenLastCalledWith(
            "بسم الله الرحمن الرحيم",
            expect.objectContaining({ lang: "ar" }),
          ),
        LOOKUP_WAIT,
      );
    },
  );

  it("restarts the debounce while the user keeps typing", async () => {
    jest.useFakeTimers();
    try {
      await renderWithTheme(<FindAyahScreen entry="search" />);
      const field = screen.getByPlaceholderText(t(SEARCH_PLACEHOLDER));
      await fireEvent.changeText(field, "ab");
      await act(async () => {
        jest.advanceTimersByTime(200);
      });
      await fireEvent.changeText(field, "abc");
      await act(async () => {
        jest.advanceTimersByTime(200);
      });
      expect(detector()).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(100);
        jest.runOnlyPendingTimers();
      });
      expect(detector()).toHaveBeenCalledTimes(1);
      expect(detector()).toHaveBeenCalledWith("abc", expect.anything());
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ["result", (d: ReturnType<typeof deferred<VerseDetectionHit[]>>) => d.resolve([HIT])],
    ["failure", (d: ReturnType<typeof deferred<VerseDetectionHit[]>>) => d.reject(new Error("x"))],
  ])("drops a stale lookup's %s once the query changed", async (_label, settle) => {
    const stale = deferred<VerseDetectionHit[]>();
    detector().mockReturnValueOnce(stale.promise).mockResolvedValue([HIT_2]);
    await renderWithTheme(<FindAyahScreen entry="search" />);
    const field = screen.getByPlaceholderText(t(SEARCH_PLACEHOLDER));
    await fireEvent.changeText(field, "first");
    await waitFor(() => expect(detector()).toHaveBeenCalledTimes(1), LOOKUP_WAIT);
    await search(SEARCH_PLACEHOLDER, "second");
    await act(async () => {
      settle(stale);
      await stale.promise.catch(() => undefined);
    });
    expect(screen.getByText(HIT_2.translation)).toBeTruthy();
    expect(screen.queryByText(HIT.translation)).toBeNull();
    expect(screen.queryByText(t("common.tryAgain"))).toBeNull();
  });
});

describe("Find an ayah — verse detector entry", () => {
  beforeEach(resetFindMocks);

  it("detects right away when dictation finishes, without waiting for the debounce", async () => {
    mockStt.available = true;
    mockStt.listening = true;
    jest.useFakeTimers();
    try {
      const view = await renderWithTheme(<FindAyahScreen entry="detector" />);
      expect(screen.getAllByText(t("quran.detector.listening")).length).toBeGreaterThan(0);
      // No "how it works" callout while dictating.
      expect(screen.queryByText(t("quran.detector.detectHint"))).toBeNull();
      await act(async () => mockSttOptions?.onTranscript("kursi"));
      mockStt.listening = false;
      await view.rerender(<FindAyahScreen entry="detector" />);
      await act(async () => {
        jest.advanceTimersByTime(5);
      });
      expect(detector()).toHaveBeenCalledWith("kursi", expect.anything());
    } finally {
      jest.useRealTimers();
    }
  });

  it("waits for the debounce when dictation ends with too short a text", async () => {
    mockStt.available = true;
    mockStt.listening = true;
    jest.useFakeTimers();
    try {
      const view = await renderWithTheme(<FindAyahScreen entry="detector" />);
      await act(async () => mockSttOptions?.onTranscript("k"));
      mockStt.listening = false;
      await view.rerender(<FindAyahScreen entry="detector" />);
      await act(async () => {
        jest.advanceTimersByTime(5);
      });
      expect(detector()).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("dictates, stops, clears and switches the text to Arabic", async () => {
    mockStt.available = true;
    const view = await renderWithTheme(<FindAyahScreen entry="detector" />);
    await fireEvent.press(screen.getByLabelText(t("quran.detector.dictate")));
    expect(mockStt.start).toHaveBeenCalledWith("verse", "", "other");
    await fireEvent.press(screen.getByText(t("quran.detector.langArabic")));
    await fireEvent.press(screen.getByLabelText(t("quran.detector.dictate")));
    expect(mockStt.start).toHaveBeenLastCalledWith("verse", "", "arabic");
    const field = screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER));
    expect(flattenStyle(field.props.style)).toMatchObject({
      textAlign: "right",
      writingDirection: "rtl",
    });

    await fireEvent.changeText(field, "abc");
    await fireEvent.press(screen.getByLabelText(t("search.clear")));
    expect(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER)).props.value).toBe("");
    expect(screen.queryByLabelText(t("search.clear"))).toBeNull();

    mockStt.listening = true;
    await view.rerender(<FindAyahScreen entry="detector" />);
    const mic = screen.getByLabelText(t("quran.detector.stopDictate"));
    expect(mic.props.accessibilityHint).toBe(t("quran.detector.listening"));
    await fireEvent.press(mic);
    expect(mockStt.stop).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER)), "x");
    expect(mockStt.abort).toHaveBeenCalled();
  });

  it.each([true, false])("runs an example chip (dictating: %s)", async (listening) => {
    mockStt.available = true;
    mockStt.listening = listening;
    await renderWithTheme(<FindAyahScreen entry="detector" />);
    await fireEvent.press(screen.getByText(t("quran.detector.exampleIkhlas")));
    expect(mockStt.abort).toHaveBeenCalledTimes(listening ? 1 : 0);
    expect(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER)).props.value).toBe("Al-Ikhlas");
    await waitFor(
      () =>
        expect(detector()).toHaveBeenCalledWith(
          "Al-Ikhlas",
          expect.objectContaining({ lang: "en" }),
        ),
      LOOKUP_WAIT,
    );
  });

  it("features the best match, expands it, and lists the other matches", async () => {
    detector().mockResolvedValue([HIT, HIT_2]);
    await renderWithTheme(<FindAyahScreen entry="detector" />);
    await search(DETECTOR_PLACEHOLDER, "allah");
    expect(screen.getByText(t("quran.detector.bestMatch"))).toBeTruthy();
    expect(screen.getByText(t("quran.detector.otherMatches"))).toBeTruthy();
    // The best match opens expanded; collapse it, then expand the other one.
    await fireEvent.press(screen.getByLabelText(t("quran.detector.showLess")));
    expect(screen.queryByLabelText(t("quran.detector.showLess"))).toBeNull();
    const readFull = screen.getAllByLabelText(t("quran.detector.readFull"));
    await fireEvent.press(readFull[1]);
    expect(screen.getByText(HIT_2.transliteration)).toBeTruthy();

    await fireEvent.press(screen.getAllByText(t("quran.detector.openInQuran"))[0]);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "2", ayah: "255" },
    });
    await fireEvent.press(screen.getAllByLabelText(t("quran.shareAyah"))[1]);
    expect(mockShare).toHaveBeenCalledWith(expect.objectContaining({ shareKey: "112:1" }));
  });

  it("collapses everything when a lookup finds nothing", async () => {
    await renderWithTheme(<FindAyahScreen entry="detector" />);
    await search(DETECTOR_PLACEHOLDER, "zzq");
    expect(screen.getByText(t("quran.find.noResultsTitle"))).toBeTruthy();
    expect(screen.queryByText(t("quran.detector.bestMatch"))).toBeNull();
  });

  describe("two-pane (wide) layout", () => {
    it("shows a placeholder until there is something to show", async () => {
      setMockWindowSize(1200);
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      // Header title + the results-pane placeholder; the hint moves out of the composer.
      expect(screen.getAllByText(t("quran.find.title"))).toHaveLength(2);
      expect(screen.getAllByText(t("quran.detector.detectHint"))).toHaveLength(1);
    });

    it("shows the detecting skeleton beside the composer", async () => {
      setMockWindowSize(1200);
      detector().mockReturnValue(new Promise(() => undefined));
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      await fireEvent.changeText(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER)), "allah");
      expect(await screen.findByLabelText(t("quran.detector.detecting"))).toBeTruthy();
    });

    it.each([
      [1200, false],
      [1500, true],
    ])("at %ipx lays other matches out in two columns: %s", async (width, grid) => {
      setMockWindowSize(width);
      detector().mockResolvedValue([HIT, HIT_2, HIT_3]);
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      await search(DETECTOR_PLACEHOLDER, "allah");
      const cell = screen.getByTestId("find-ayah-result-112:1").parent;
      expect(flattenStyle(cell?.props.style).flexBasis).toBe(grid ? "45%" : undefined);
      expect(screen.getByText(t("quran.detector.bestMatch"))).toBeTruthy();
    });
  });

  describe("Type / Recite modes", () => {
    it("hides the switch where the listener can't run", async () => {
      setMockSearchParams({ mode: "recite" });
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      expect(screen.queryByText(t("reciteToFind.mode.type"))).toBeNull();
      expect(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER))).toBeTruthy();
    });

    it("follows a recite deep link (array param) and switches back to Type", async () => {
      mockReciteAvailable = true;
      setMockSearchParams({ mode: ["recite"] });
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      expect(screen.getByText("recite-panel:narrow")).toBeTruthy();
      await fireEvent.press(screen.getByText(t("reciteToFind.mode.type")));
      expect(screen.getByPlaceholderText(t(DETECTOR_PLACEHOLDER))).toBeTruthy();
    });

    it("follows a param change on an already-open detector", async () => {
      mockReciteAvailable = true;
      setMockSearchParams({ mode: "recite" });
      const view = await renderWithTheme(<FindAyahScreen entry="detector" />);
      setMockSearchParams({ mode: "type" });
      await view.rerender(<FindAyahScreen entry="detector" />);
      expect(await screen.findByPlaceholderText(t(DETECTOR_PLACEHOLDER))).toBeTruthy();
      setMockSearchParams({ mode: "recite" });
      await view.rerender(<FindAyahScreen entry="detector" />);
      expect(await screen.findByText("recite-panel:narrow")).toBeTruthy();
    });

    it("keeps the user's choice without a param, in the wide layout", async () => {
      mockReciteAvailable = true;
      setMockWindowSize(1200);
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      await fireEvent.press(screen.getByText(t("reciteToFind.mode.recite")));
      expect(screen.getByText("recite-panel:wide")).toBeTruthy();
    });
  });
});

describe("FindAyahScreen — back and TV", () => {
  beforeEach(resetFindMocks);

  it.each([
    ["detector", "/library"],
    ["search", "/"],
  ] as const)("%s goes back to %s", async (entry, fallback) => {
    await renderWithTheme(<FindAyahScreen entry={entry} />);
    await fireEvent.press(screen.getByLabelText(t("common.goBack")));
    expect(mockGoBack).toHaveBeenCalledWith(mockRouter, fallback);
  });

  it("explains the missing microphone on TV and offers text search", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<FindAyahScreen entry="detector" />);
      expect(screen.getByText(t("common.tvUnavailableTitle"))).toBeTruthy();
      await fireEvent.press(screen.getByText(t("quran.searchTitle")));
      expect(mockRouter.push).toHaveBeenCalledWith("/quran/search");
    } finally {
      restore();
    }
  });

  it("keeps the Qur'an search usable on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<FindAyahScreen entry="search" />);
      expect(screen.getByPlaceholderText(t(SEARCH_PLACEHOLDER))).toBeTruthy();
      expect(screen.queryByText(t("common.tvUnavailableTitle"))).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("FindAyahResultCard — variants", () => {
  const renderCard = (props: Partial<Parameters<typeof FindAyahResultCard>[0]> = {}) =>
    renderWithTheme(
      <ReadingTypographyProvider surface="quran">
        <FindAyahResultCard hit={HIT_2} onOpen={jest.fn()} {...props} />
      </ReadingTypographyProvider>,
    );
  const card = (hit: VerseDetectionHit = HIT_2) =>
    flattenStyle(screen.getByTestId(`find-ayah-result-${hit.surah}:${hit.ayah}`).props.style);

  it("is a plain card without a popular name, Arabic or actions", async () => {
    await renderCard();
    expect(screen.getByText("Al-Ikhlas")).toBeTruthy();
    expect(screen.queryByText(t("quran.detector.bestMatch"))).toBeNull();
    expect(screen.queryByRole("button", { name: t("quran.shareAyah") })).toBeNull();
    expect(screen.queryByLabelText(t("quran.detector.readFull"))).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(card().borderColor).toBe(card().backgroundColor);
  });

  it("detailed (not featured) has a transparent border and shows the English name", async () => {
    await renderCard({ detailed: true, onToggleExpanded: jest.fn() });
    expect(card().borderColor).toBe("transparent");
    expect(screen.getByText("Sincerity")).toBeTruthy();
    expect(screen.getByText(t("quran.detector.confidence", { percent: "50%" }))).toBeTruthy();
    // Read-full without share.
    expect(screen.getByLabelText(t("quran.detector.readFull"))).toBeTruthy();
    expect(screen.queryByLabelText(t("quran.shareAyah"))).toBeNull();
  });

  it("expanded shows the transliteration and a show-less toggle", async () => {
    const onToggleExpanded = jest.fn();
    await renderCard({ detailed: true, expanded: true, onToggleExpanded });
    expect(screen.getByText(HIT_2.transliteration)).toBeTruthy();
    const toggle = screen.getByLabelText(t("quran.detector.showLess"));
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));
    await fireEvent.press(toggle);
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);
  });

  it("highlights the query in the Arabic text with the reader's Arabic font", async () => {
    const hit = { ...HIT, query: "ٱللَّهُ" };
    await renderCard({ hit, detailed: true });
    const arabic = screen.getByText(hit.arabic);
    expect(flattenStyle(arabic.props.style).fontFamily).toEqual(expect.any(String));
    expect(arabic.props.accessibilityLanguage).toBe("ar");
  });

  it("uses the reader's Arabic font when the query matches no Arabic", async () => {
    const hit = { ...HIT, query: "zzz" };
    await renderCard({ hit, detailed: true });
    const arabic = screen.getByText(hit.arabic);
    expect(flattenStyle(arabic.props.style).fontFamily).toEqual(expect.any(String));
  });

  it("gives the open target a TV focus height", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderCard();
      const body = screen.getByRole("button");
      expect(flattenStyle(body.props.style).minHeight).toEqual(expect.any(Number));
    } finally {
      restore();
    }
  });
});
