import type { Ayah, Surah } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";
import { useSurahPlayback } from "@/components/quran/surah-reader/use-surah-playback";
import { RECITERS } from "@/lib/quran-audio";
import { buildAyah } from "@/test-support/fixtures/quran";
import { lastCallArgs } from "@/test-support/mock-calls";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

const mockSetLastRead = jest.fn(async () => {});
jest.mock("@/stores/quran-store", () => ({
  useQuranActions: () => ({ setLastRead: mockSetLastRead }),
}));

const mockUpdateQuranPrefs = jest.fn(async () => {});
jest.mock("@/lib/settings/quran-shortcuts", () => ({
  updateQuranPrefs: (patch: unknown) => mockUpdateQuranPrefs(patch),
}));

const mockTtsVoice = jest.fn((_lang: string): string | undefined => "voice-1");
jest.mock("@/lib/settings/tts-voice", () => ({
  useTtsVoice: (lang: string) => mockTtsVoice(lang),
}));

const SURAH: Surah = {
  number: 2,
  nameArabic: "البقرة",
  nameEnglish: "The Cow",
  nameTransliteration: "Al-Baqarah",
  revelationPlace: "madinah",
  ayahCount: 3,
  bismillahPre: true,
};

const AYAHS: Ayah[] = [1, 2, 3].map((n) => buildAyah({ surah: 2, ayah: n, global: 7 + n }));

type Props = Parameters<typeof useSurahPlayback>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    surah: SURAH,
    surahNumber: 2,
    ayahs: AYAHS,
    translation: { "1": "Alif Lam Mim" },
    prefs: {
      preferredReciterDir: RECITERS[1].dir,
      repeatMode: "off",
      repeatRange: undefined,
      translationAudio: "after",
    },
    translationLocale: "en",
    tv: false,
    currentAudioId: undefined,
    audioActiveKey: undefined,
    topVisibleAyahRef: { current: null },
    ...overrides,
  } as Props;
  return renderHook(() => useSurahPlayback(props));
}

describe("useSurahPlayback", () => {
  beforeEach(() => {
    resetAudioPlayerMock();
    mockSetLastRead.mockClear();
    mockUpdateQuranPrefs.mockClear();
    mockTtsVoice.mockClear();
  });

  it("resolves the preferred reciter and pushes the repeat plan + translation audio", async () => {
    const { result } = await setup();
    expect(result.current.reciter).toBe(RECITERS[1]);
    expect(result.current.reciterDir).toBe(RECITERS[1].dir);
    expect(result.current.ttsVoiceId).toBe("voice-1");
    expect(mockTtsVoice).toHaveBeenCalledWith(result.current.ttsLang);
    expect(result.current.repeatPlan).toEqual({ mode: "off" });
    expect(mockAudioPlayer.setRepeatPlan).toHaveBeenCalledWith({ mode: "off" });
    expect(mockAudioPlayer.setTranslationAudio).toHaveBeenCalledWith("after");
  });

  it("falls back to the first reciter and turns translation audio off when unset", async () => {
    const { result } = await setup({
      prefs: {
        preferredReciterDir: "unknown-dir",
        repeatMode: "range",
        repeatRange: { start: 2, end: 9 },
        translationAudio: undefined,
      },
    } as Partial<Props>);
    expect(result.current.reciter).toBe(RECITERS[0]);
    expect(result.current.repeatPlan).toEqual({ mode: "range", start: 2, end: 3 });
    expect(mockAudioPlayer.setTranslationAudio).toHaveBeenCalledWith("off");
  });

  it("never queues translation TTS on TV", async () => {
    await setup({ tv: true });
    expect(mockAudioPlayer.setTranslationAudio).toHaveBeenCalledWith("off");
  });

  it("playFrom queues the surah tracks and records an audio last-read", async () => {
    const { result } = await setup();
    await act(async () => result.current.playFrom(1));
    const [tracks, index, opts] = lastCallArgs(mockAudioPlayer.play) as [
      Array<{ id: string }>,
      number,
      { sourceHref: string },
    ];
    expect(tracks.map((t) => t.id)).toEqual(["2:1", "2:2", "2:3"]);
    expect(index).toBe(1);
    expect(opts).toEqual({ sourceHref: "/quran/2" });
    expect(mockSetLastRead).toHaveBeenCalledWith(2, 2, { isAudio: true });
  });

  it("playFrom is a no-op before the surah loads", async () => {
    const { result } = await setup({ surah: undefined });
    await act(async () => result.current.playFrom(0));
    expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    expect(mockSetLastRead).not.toHaveBeenCalled();
  });

  describe("handleReciterSelect", () => {
    it("persists the same reciter without restarting playback", async () => {
      const { result } = await setup({ currentAudioId: "2:2" });
      await act(async () => result.current.handleReciterSelect(RECITERS[1].dir));
      expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ preferredReciterDir: RECITERS[1].dir });
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    });

    it("does not touch the player when nothing from this surah plays", async () => {
      const { result } = await setup({ currentAudioId: undefined });
      await act(async () => result.current.handleReciterSelect(RECITERS[2].dir));
      expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ preferredReciterDir: RECITERS[2].dir });
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    });

    it("does not touch the player for another surah's track", async () => {
      const { result } = await setup({ currentAudioId: "3:1" });
      await act(async () => result.current.handleReciterSelect(RECITERS[2].dir));
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    });

    it("ignores a playing ayah that is not in the list", async () => {
      const { result } = await setup({ currentAudioId: "2:99" });
      await act(async () => result.current.handleReciterSelect(RECITERS[2].dir));
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    });

    it("swaps the reciter mid-session at the playing ayah", async () => {
      const { result } = await setup({ currentAudioId: "2:3" });
      await act(async () => result.current.handleReciterSelect(RECITERS[2].dir));
      const [tracks, index] = lastCallArgs(mockAudioPlayer.play) as [
        Array<{ uri: string }>,
        number,
      ];
      expect(index).toBe(2);
      expect(tracks[0].uri).toContain(RECITERS[2].dir);
    });
  });

  describe("playOrToggleAyah", () => {
    it("ignores an out-of-range index", async () => {
      const { result } = await setup();
      await act(async () => result.current.playOrToggleAyah(10));
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
      expect(mockAudioPlayer.toggle).not.toHaveBeenCalled();
    });

    it("toggles the ayah that is already current", async () => {
      const { result } = await setup({ currentAudioId: "2:2" });
      await act(async () => result.current.playOrToggleAyah(1));
      expect(mockAudioPlayer.toggle).toHaveBeenCalledTimes(1);
      expect(mockAudioPlayer.play).not.toHaveBeenCalled();
    });

    it("starts another ayah", async () => {
      const { result } = await setup({ currentAudioId: "2:2" });
      await act(async () => result.current.playOrToggleAyah(0));
      expect(lastCallArgs(mockAudioPlayer.play)[1]).toBe(0);
    });
  });

  describe("playPauseSurah", () => {
    it("toggles this surah's audio when active", async () => {
      const { result } = await setup({ audioActiveKey: "2:1" });
      await act(async () => result.current.playPauseSurah());
      expect(mockAudioPlayer.toggle).toHaveBeenCalledTimes(1);
    });

    it("starts from the first ayah when nothing is on screen yet", async () => {
      const { result } = await setup();
      await act(async () => result.current.playPauseSurah());
      expect(lastCallArgs(mockAudioPlayer.play)[1]).toBe(0);
    });

    it("starts from the top-most ayah on screen, clamped to the list", async () => {
      const { result } = await setup({ topVisibleAyahRef: { current: 40 } });
      await act(async () => result.current.playPauseSurah());
      expect(lastCallArgs(mockAudioPlayer.play)[1]).toBe(2);
    });
  });
});
