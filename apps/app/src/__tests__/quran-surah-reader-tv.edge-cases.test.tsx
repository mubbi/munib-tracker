import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import SurahReaderScreen from "@/app/quran/[surah]";
import { TV_AYAH_PAGE_SIZE } from "@/components/quran/surah-reader/use-tv-ayah-window";
import { quranNotesStore } from "@/stores/quran-notes-store";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { usePlatform } from "@/test-support/platform";
import { renderWithQueryClient } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
// Remote content (tajweed, word-by-word, tafsir, remote editions) is never fetched in tests.
jest.mock("@/hooks/use-quran", () => ({
  useAyahWordSegments: () => ({ data: undefined }),
  useRemoteEditionSurah: () => ({ data: undefined, isLoading: false, isError: false }),
  useSurahTajweed: () => ({ data: undefined }),
  useSurahWords: () => ({ data: undefined }),
  useTafsirSurah: () => ({ data: undefined, isLoading: false, isError: false }),
}));
jest.mock("@/hooks/use-share-content-card", () => ({
  ...jest.requireActual("@/hooks/use-share-content-card"),
  useShareContentCard: () => ({
    share: jest.fn(),
    activeShareKey: null,
    gesturePendingKey: null,
    SnapshotHost: null,
  }),
}));
jest.mock("@/hooks/use-quran-reading-recorder", () => ({
  useQuranReadingRecorder: () => ({
    resume: jest.fn(),
    pause: jest.fn(),
    tick: jest.fn(),
    noteAyahRange: jest.fn(),
    notePage: jest.fn(),
  }),
}));
jest.mock("@/components/content-report/content-report-button", () => ({
  ContentReportButton: () => null,
}));

/** Al-Baqarah: 286 ayahs, far more than one TV page. */
const LONG_SURAH = "2";
const LONG_SURAH_AYAHS = 286;

function mountedAyahRows(): number {
  return screen.queryAllByTestId(/^ayah-row-\d+$/).length;
}

function hasRow(ayah: number): boolean {
  return screen.queryByTestId(`ayah-row-${ayah}`) != null;
}

async function renderReader(params: Record<string, string>) {
  setMockSearchParams(params);
  const view = await renderWithQueryClient(<SurahReaderScreen />);
  await screen.findByTestId("ayah-row-1");
  return view;
}

describe("Surah reader on TV: mounted ayah window (MOB-Q-17)", () => {
  usePlatform({ OS: "android", isTV: true });

  beforeEach(async () => {
    jest.clearAllMocks();
    resetExpoRouterMock();
    resetAudioPlayerMock();
    await AsyncStorage.clear();
    await act(async () => {
      await quranNotesStore.getState().load();
    });
  });

  it("mounts one page of ayah cards and offers Show more for the rest", async () => {
    await renderReader({ surah: LONG_SURAH });

    expect(mountedAyahRows()).toBe(TV_AYAH_PAGE_SIZE);
    expect(hasRow(TV_AYAH_PAGE_SIZE)).toBe(true);
    expect(hasRow(TV_AYAH_PAGE_SIZE + 1)).toBe(false);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("mounts another page per Show more and drops the button at the end of the surah", async () => {
    await renderReader({ surah: LONG_SURAH });

    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(mountedAyahRows()).toBe(2 * TV_AYAH_PAGE_SIZE);

    // 286 ayahs: six more pages reach the end (the last one is short, never past it).
    for (let page = 0; page < 6; page += 1) {
      await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    }
    expect(mountedAyahRows()).toBe(LONG_SURAH_AYAHS);
    expect(hasRow(LONG_SURAH_AYAHS)).toBe(true);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("reaches past a deep-linked ayah beyond the first page", async () => {
    await renderReader({ surah: LONG_SURAH, ayah: "100" });

    expect(hasRow(100)).toBe(true);
    // Ten cards lead past the anchor so D-pad Down has somewhere to go.
    expect(mountedAyahRows()).toBe(110);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("grows to the playing ayah and keeps those cards when playback stops", async () => {
    const view = await renderReader({ surah: LONG_SURAH });
    expect(hasRow(150)).toBe(false);

    mockAudioPlayer.current = { id: `${LONG_SURAH}:150` };
    mockAudioPlayer.isPlaying = true;
    await view.rerender(<SurahReaderScreen />);
    expect(hasRow(150)).toBe(true);
    expect(mountedAyahRows()).toBe(160);

    // Playback ends: the focused card must not unmount under the D-pad.
    resetAudioPlayerMock();
    await view.rerender(<SurahReaderScreen />);
    expect(mountedAyahRows()).toBe(160);
  });

  it("ignores audio playing in another surah", async () => {
    const view = await renderReader({ surah: LONG_SURAH });

    mockAudioPlayer.current = { id: "3:150" };
    await view.rerender(<SurahReaderScreen />);
    expect(mountedAyahRows()).toBe(TV_AYAH_PAGE_SIZE);
  });

  it("starts over at one page when the reader moves to another surah", async () => {
    const view = await renderReader({ surah: LONG_SURAH });
    await fireEvent.press(screen.getByRole("button", { name: "Show more" }));
    expect(mountedAyahRows()).toBe(2 * TV_AYAH_PAGE_SIZE);

    // Aal-Imran: 200 ayahs.
    setMockSearchParams({ surah: "3" });
    await view.rerender(<SurahReaderScreen />);
    expect(mountedAyahRows()).toBe(TV_AYAH_PAGE_SIZE);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("mounts a short surah whole, without Show more", async () => {
    // Al-Kawthar: 3 ayahs.
    await renderReader({ surah: "108" });

    expect(mountedAyahRows()).toBe(3);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
