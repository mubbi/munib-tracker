import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { AyahTafsirSheetHost } from "@/components/quran/ayah-tafsir-sheet-host";
import { QuranAyahRangeCards } from "@/components/quran/quran-ayah-range-cards";
import { QuranWordStudyProviders } from "@/components/quran/word-by-word";
import {
  loadQuranAyahCardsRanges,
  type QuranAyahCardData,
  type QuranAyahCardsPayload,
} from "@/lib/quran-ayah-range";
import type { ZikrQuranRange } from "@/lib/zikr-quran";
import type { HifzStatus } from "@/stores/hifz-store";
import { lastProps } from "@/test-support/mock-calls";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { setReadingDisplayState } from "@/test-support/settings";

const mockAudio = {
  current: null as { id: string } | null,
  isPlaying: false,
  isBuffering: false,
  isLoaded: true,
  play: jest.fn(),
  toggle: jest.fn(),
};
const mockToggleBookmark = jest.fn(async (_surah: number, _ayah: number) => true);
const mockShare = {
  share: jest.fn(async (_payload: unknown) => undefined),
  isSharing: jest.fn((_key: string) => false),
  isGesturePending: jest.fn((_key: string) => false),
  SnapshotHost: null,
};
const mockCycle = jest.fn(
  async (_surah: number, _ayah: number): Promise<HifzStatus | null> => "review",
);

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/quran-pronunciation/availability", () => ({
  isPronunciationCheckPlatformAvailable: () => false,
}));
jest.mock("@/providers/audio-player-provider", () => ({
  useAudioPlayerContext: () => mockAudio,
}));
jest.mock("@/stores/quran-store", () => ({
  useQuranPrefs: () => ({ preferredReciterDir: "Alafasy_128kbps" }),
  useQuranBookmarks: () => [],
  useQuranActions: () => ({ toggleBookmark: mockToggleBookmark }),
}));
jest.mock("@/stores/hifz-store", () => ({
  ...jest.requireActual("@/stores/hifz-store"),
  useEnsureHifzLoaded: () => {},
  useHifzMap: () => ({}),
  useHifzActions: () => ({ cycle: mockCycle }),
}));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: () => mockShare,
}));
jest.mock("@/components/content-report/content-report-button", () => ({
  ContentReportButton: () => null,
}));
jest.mock("@/components/quran/ayah-tafsir-sheet-host", () => ({
  AyahTafsirSheetHost: jest.fn(() => null),
}));
jest.mock("@/components/quran/word-by-word", () => {
  const actual = jest.requireActual("@/components/quran/word-by-word");
  return {
    ...actual,
    QuranWordStudyProviders: jest.fn((props: { children: ReactNode }) =>
      actual.QuranWordStudyProviders(props),
    ),
  };
});
jest.mock("@/lib/quran-ayah-range", () => ({
  ...jest.requireActual("@/lib/quran-ayah-range"),
  loadQuranAyahCardsRanges: jest.fn(),
}));
jest.mock("@/lib/translation-locale", () => ({
  ...jest.requireActual("@/lib/translation-locale"),
  resolveQuranEditionId: jest.fn(() => "en-sahih"),
}));

const loadMock = jest.mocked(loadQuranAyahCardsRanges);

function card(overrides: Partial<QuranAyahCardData> = {}): QuranAyahCardData {
  return {
    ayah: 255,
    arabic: "ٱللَّهُ لَآ إِلَٰهَ إِلَّا هُوَ",
    transliteration: "Allahu la ilaha illa huwa",
    translation: "Allah — there is no deity except Him",
    sajda: false,
    ...overrides,
  };
}

function section(overrides: Partial<QuranAyahCardsPayload> = {}): QuranAyahCardsPayload {
  return {
    surah: 2,
    surahName: "Al-Baqarah",
    nameArabic: "ٱلْبَقَرَة",
    nameEnglish: "The Cow",
    revelationPlace: "madinah",
    ayahCount: 286,
    ayahs: [card()],
    ...overrides,
  };
}

const KURSI_RANGE: ZikrQuranRange = { surah: 2, ayahFrom: 255, ayahTo: 255 };

type Props = Parameters<typeof QuranAyahRangeCards>[0];

/** Renders the cards on the ayah study layout (the detail opens on the mushaf passage). */
async function renderCards(overrides: Partial<Props> = {}, waitForPlay = true) {
  const props: Props = { ranges: [KURSI_RANGE], sourceHref: "/zikr/detail/kursi", ...overrides };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderWithTheme(
    <QueryClientProvider client={client}>
      <QuranAyahRangeCards {...props} />
    </QueryClientProvider>,
  );
  if (waitForPlay) {
    await screen.findByRole("button", { name: /^(Play|Pause)$/ });
    await fireEvent.press(screen.getByRole("radio", { name: "Ayah study" }));
  }
  return props;
}

describe("QuranAyahRangeCards edge cases", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(async () => {
    jest.clearAllMocks();
    resetExpoRouterMock();
    resetToastMock();
    mockAudio.current = null;
    mockAudio.isPlaying = false;
    mockAudio.isBuffering = false;
    mockAudio.isLoaded = true;
    setReadingDisplayState({ showTransliteration: true, showTranslation: true });
    loadMock.mockResolvedValue([section()]);
    await resetPreferences();
  });

  it("offers a retry when the ranges fail to load, and reloads on retry", async () => {
    loadMock.mockRejectedValue(new Error("offline"));
    await renderCards({}, false);
    const retry = await screen.findByText("Try again", {}, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    const calls = loadMock.mock.calls.length;
    loadMock.mockResolvedValue([section()]);
    await fireEvent.press(retry);
    expect(await screen.findByRole("button", { name: "Play" }, { timeout: 5000 })).toBeTruthy();
    expect(loadMock.mock.calls.length).toBeGreaterThan(calls);
  });

  it("does nothing on Play when the sections hold no ayahs", async () => {
    loadMock.mockResolvedValue([section({ ayahs: [] })]);
    await renderCards();
    await fireEvent.press(screen.getByRole("button", { name: "Play" }));
    expect(mockAudio.play).not.toHaveBeenCalled();
  });

  it("omits recite-along when the single range isn't a valid passage", async () => {
    await renderCards({ ranges: [{ surah: 0, ayahFrom: 1, ayahTo: 1 }] });
    expect(screen.queryByText("Recite along")).toBeNull();
  });

  it("lays out right-to-left translations for an RTL translation locale", async () => {
    await setPreferences({ translationLocale: "ur" });
    await renderCards();
    await fireEvent.press(screen.getByRole("button", { name: "Play" }));
    const [tracks] = mockAudio.play.mock.calls[0] as [Array<{ id: string }>];
    expect(tracks.map((track) => track.id)).toEqual(["2:255"]);
    expect(screen.getByText("Allah — there is no deity except Him")).toBeTruthy();
  });

  it("falls back to English track metadata without a translation locale", async () => {
    await setPreferences({ translationLocale: "" as never });
    await renderCards();
    await fireEvent.press(screen.getByRole("button", { name: "Play" }));
    expect(mockAudio.play).toHaveBeenCalledWith(expect.any(Array), 0, {
      sourceHref: "/zikr/detail/kursi",
    });
  });

  it.each([
    [true, false, true],
    [true, true, false],
    [false, false, false],
  ])(
    "reports buffering to the word-study layer (buffering=%p loaded=%p → %p)",
    async (isBuffering, isLoaded, expected) => {
      mockAudio.isBuffering = isBuffering;
      mockAudio.isLoaded = isLoaded;
      await renderCards();
      expect(lastProps(jest.mocked(QuranWordStudyProviders)).audioIsBuffering).toBe(expected);
    },
  );

  it("uses the surah name in the banner when the English name is missing", async () => {
    loadMock.mockResolvedValue([
      section({ nameEnglish: "" }),
      section({ surah: 112, surahName: "Al-Ikhlas", nameArabic: "", ayahs: [card({ ayah: 1 })] }),
    ]);
    await renderCards({ ranges: [KURSI_RANGE, { surah: 112, ayahFrom: 1, ayahTo: 1 }] });
    expect(screen.getByText("Al-Baqarah  ·  Madani  ·  286 ayahs")).toBeTruthy();
  });

  it("opens and closes tafsir from the inline actions", async () => {
    await renderCards();
    await fireEvent.press(screen.getByLabelText("More actions for ayah 255"));
    await fireEvent.press(screen.getByText("Tafsir"));
    expect(lastProps(jest.mocked(AyahTafsirSheetHost)).ayah).toBe(255);
    await act(async () => lastProps(jest.mocked(AyahTafsirSheetHost)).onClose());
    expect(lastProps(jest.mocked(AyahTafsirSheetHost)).ayah).toBeNull();
  });

  it("confirms a hifz change from the inline actions", async () => {
    await renderCards();
    await fireEvent.press(screen.getByLabelText("More actions for ayah 255"));
    await fireEvent.press(screen.getByLabelText("Mark needs review"));
    const dialog = screen.getByTestId("sheet");
    expect(within(dialog).getByText("Update Hifz status?")).toBeTruthy();
    const buttons = within(dialog).getAllByRole("button", { name: "Mark needs review" });
    await fireEvent.press(buttons[buttons.length - 1]);
    expect(mockCycle).toHaveBeenCalledWith(2, 255);
    expect(mockToast.info).toHaveBeenCalled();
    expect(screen.queryByText("Update Hifz status?")).toBeNull();
  });

  describe("on TV", () => {
    beforeEach(() => onPlatform({ isTV: true }));

    it("plays the selected ayah from the action sheet and closes it", async () => {
      await renderCards();
      await fireEvent.press(screen.getByLabelText(/^2:255, /));
      await fireEvent.press(within(screen.getByTestId("sheet")).getByLabelText("Play ayah 255"));
      expect(mockAudio.play).toHaveBeenCalledWith(expect.any(Array), 0, expect.any(Object));
      expect(screen.queryByTestId("sheet")).toBeNull();
    });

    it("shows pause for the playing ayah and bookmarks from the sheet", async () => {
      mockAudio.current = { id: "2:255" };
      mockAudio.isPlaying = true;
      await renderCards();
      await fireEvent.press(screen.getByLabelText(/^2:255, /));
      const sheet = screen.getByTestId("sheet");
      expect(within(sheet).getByLabelText("Pause verse")).toBeTruthy();
      await fireEvent.press(within(sheet).getByLabelText("Save ayah"));
      expect(mockToggleBookmark).toHaveBeenCalledWith(2, 255);
    });
  });
});
