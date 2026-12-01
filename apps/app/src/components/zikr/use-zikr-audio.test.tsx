import { act, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";

import {
  useZikrAudio,
  useZikrListAudio,
  zikrAudioTracks,
  zikrHasAudio,
} from "@/components/zikr/use-zikr-audio";
import { DEFAULT_RECITER_DIR } from "@/lib/quran-audio";
import * as quranMeta from "@/lib/quran-meta";
import {
  AudioContext,
  type AudioContextValue,
  SSR_AUDIO_CONTEXT,
} from "@/providers/audio-player-context";
import { quranStore } from "@/stores/quran-store";
import { buildZikrItem } from "@/test-support/fixtures/zikr";

const RECITER = "Alafasy_128kbps";

function player(overrides: Partial<AudioContextValue> = {}): AudioContextValue {
  return {
    ...SSR_AUDIO_CONTEXT,
    play: jest.fn(),
    toggle: jest.fn(),
    stop: jest.fn(),
    ...overrides,
  };
}

function wrapperFor(value: { current: AudioContextValue }) {
  return ({ children }: { children: ReactNode }) => (
    <AudioContext.Provider value={value.current}>{children}</AudioContext.Provider>
  );
}

describe("zikrAudioTracks / zikrHasAudio", () => {
  it("uses the zikr's own recording when it has one", () => {
    const item = buildZikrItem({ audioUri: "https://example.test/a.mp3" });
    expect(zikrHasAudio(item)).toBe(true);
    expect(zikrAudioTracks(item, RECITER)).toEqual([
      expect.objectContaining({ id: item.id, uri: "https://example.test/a.mp3" }),
    ]);
  });

  it("plays a Qur'anic zikr as its ayahs (Ayat al-Kursi = 2:255, the Quls = 3 surahs)", () => {
    const kursi = buildZikrItem({ id: "after_prayer-ayat-al-kursi" });
    expect(zikrHasAudio(kursi)).toBe(true);
    const tracks = zikrAudioTracks(kursi, RECITER);
    expect(tracks.map((track) => track.id)).toEqual(["2:255"]);
    expect(tracks[0]?.uri).toContain(`${RECITER}/002255.mp3`);

    const quls = zikrAudioTracks(buildZikrItem({ id: "before_sleep-ikhlas" }), RECITER);
    expect(quls[0]?.id).toBe("112:1");
    expect(quls.at(-1)?.id).toBe("114:6");
  });

  it("recites a full-surah remembrance ayah by ayah, never as one surah file", () => {
    const mulk = zikrAudioTracks(buildZikrItem({ id: "before_sleep-mulk" }), RECITER);
    expect(mulk).toHaveLength(30);
    expect(mulk[0]?.uri).toContain(`${RECITER}/067001.mp3`);
    expect(mulk.at(-1)?.id).toBe("67:30");
  });

  it("plays only the last two ayahs of Al-Baqarah", () => {
    const tracks = zikrAudioTracks(buildZikrItem({ id: "before_sleep-baqarah-end" }), RECITER);
    expect(tracks.map((track) => track.uri)).toEqual([
      expect.stringContaining("/002285.mp3"),
      expect.stringContaining("/002286.mp3"),
    ]);
  });

  it("has no audio otherwise (Play stays hidden)", () => {
    const item = buildZikrItem();
    expect(zikrHasAudio(item)).toBe(false);
    expect(zikrAudioTracks(item, RECITER)).toEqual([]);
  });
});

describe("useZikrAudio", () => {
  const kursi = buildZikrItem({ id: "after_prayer-ayat-al-kursi", title: "Ayat al-Kursi" });

  it("plays, reports playing, pauses through toggle and stops when the zikr changes", async () => {
    const value = { current: player() };
    const { result, rerender } = await renderHook(
      ({ item }: { item: ReturnType<typeof buildZikrItem> }) => useZikrAudio(item, "/zikr/x"),
      { wrapper: wrapperFor(value), initialProps: { item: kursi } },
    );
    expect(result.current.available).toBe(true);
    expect(result.current.playing).toBe(false);

    await act(async () => result.current.toggle());
    expect(value.current.play).toHaveBeenCalledWith([expect.objectContaining({ id: "2:255" })], 0, {
      sourceHref: "/zikr/x",
    });

    // The player now holds this zikr's ayah.
    value.current = player({
      current: { id: "2:255", title: "", uri: "" },
      isPlaying: true,
      stop: value.current.stop,
      toggle: value.current.toggle,
      play: value.current.play,
    });
    await rerender({ item: kursi });
    expect(result.current.playing).toBe(true);
    await act(async () => result.current.toggle());
    expect(value.current.toggle).toHaveBeenCalledTimes(1);

    // Moving on to another zikr stops the previous recitation.
    await rerender({ item: buildZikrItem() });
    expect(value.current.stop).toHaveBeenCalledTimes(1);
    expect(result.current.available).toBe(false);
  });

  it("never stops audio that belongs to something else", async () => {
    const value = {
      current: player({ current: { id: "other", title: "", uri: "" }, isPlaying: true }),
    };
    const { result, rerender } = await renderHook(
      ({ item }: { item: ReturnType<typeof buildZikrItem> }) => useZikrAudio(item),
      { wrapper: wrapperFor(value), initialProps: { item: kursi } },
    );
    expect(result.current.playing).toBe(false);
    await rerender({ item: buildZikrItem() });
    expect(value.current.stop).not.toHaveBeenCalled();
  });

  describe("playAyah (mushaf tap)", () => {
    const baqarahEnd = buildZikrItem({ id: "before_sleep-baqarah-end" });

    it("plays the zikr's recitation from the tapped ayah", async () => {
      const value = { current: player() };
      const { result } = await renderHook(() => useZikrAudio(baqarahEnd, "/zikr/session/x"), {
        wrapper: wrapperFor(value),
      });
      await act(async () => result.current.playAyah(2, 286));
      expect(value.current.play).toHaveBeenCalledWith(
        [expect.objectContaining({ id: "2:285" }), expect.objectContaining({ id: "2:286" })],
        1,
        { sourceHref: "/zikr/session/x" },
      );
    });

    it("pauses / resumes the ayah already playing and reports it for the highlight", async () => {
      const value = {
        current: player({ current: { id: "2:285", title: "", uri: "" }, isPlaying: true }),
      };
      const { result } = await renderHook(() => useZikrAudio(baqarahEnd), {
        wrapper: wrapperFor(value),
      });
      expect(result.current.activeAyahId).toBe("2:285");
      await act(async () => result.current.playAyah(2, 285));
      expect(value.current.toggle).toHaveBeenCalledTimes(1);
      expect(value.current.play).not.toHaveBeenCalled();
    });

    it("ignores an ayah outside the zikr and highlights nothing of another queue", async () => {
      const value = {
        current: player({ current: { id: "2:255", title: "", uri: "" }, isPlaying: true }),
      };
      const { result } = await renderHook(() => useZikrAudio(baqarahEnd), {
        wrapper: wrapperFor(value),
      });
      expect(result.current.activeAyahId).toBeNull();
      await act(async () => result.current.playAyah(2, 1));
      expect(value.current.play).not.toHaveBeenCalled();
      expect(value.current.toggle).not.toHaveBeenCalled();
    });
  });

  it("works without a mounted player (idle stand-in)", async () => {
    const { result } = await renderHook(() => useZikrAudio(kursi));
    expect(result.current.available).toBe(true);
    expect(result.current.playing).toBe(false);
    expect(() => result.current.toggle()).not.toThrow();
  });
});

describe("useZikrListAudio", () => {
  it("knows which row is playing and toggles it", async () => {
    const value = { current: player() };
    const item = buildZikrItem({ id: "z1", audioUri: "https://example.test/z1.mp3" });
    const { result, rerender } = await renderHook(() => useZikrListAudio(), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle(item));
    expect(value.current.play).toHaveBeenCalledTimes(1);

    value.current = player({
      current: { id: "z1", title: "", uri: "" },
      isPlaying: true,
      toggle: value.current.toggle,
      play: value.current.play,
    });
    await rerender({});
    expect(result.current.playingId).toBe("z1");
    await act(async () => result.current.toggle(item));
    expect(value.current.toggle).toHaveBeenCalledTimes(1);
  });
});

describe("useZikrAudio edge cases", () => {
  const kursi = buildZikrItem({ id: "after_prayer-ayat-al-kursi", title: "Ayat al-Kursi" });
  const original = quranStore.getState().prefs;
  // The hook is still mounted here (RNTL unmounts after this afterEach).
  afterEach(async () => {
    await act(async () => quranStore.setState({ prefs: original }));
    jest.restoreAllMocks();
  });

  it("names the track after the zikr when the surah is unknown", () => {
    jest.spyOn(quranMeta, "getSurahByNumber").mockReturnValue(undefined);
    const [track] = zikrAudioTracks(kursi, RECITER);
    expect(track?.id).toBe("2:255");
    expect(JSON.stringify(track)).toContain("Ayat al-Kursi");
  });

  it("falls back to the default reciter when none is chosen", async () => {
    quranStore.setState({ prefs: { ...original, preferredReciterDir: "" } });
    const value = { current: player() };
    const { result } = await renderHook(() => useZikrAudio(kursi), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle());
    const [tracks, start, options] = jest.mocked(value.current.play).mock.calls[0] ?? [];
    expect(tracks?.[0]?.uri).toContain(`${DEFAULT_RECITER_DIR}/002255.mp3`);
    expect(start).toBe(0);
    expect(options).toBeUndefined();
  });

  it("is unavailable and inert without a zikr", async () => {
    const value = { current: player() };
    const { result } = await renderHook(() => useZikrAudio(null), {
      wrapper: wrapperFor(value),
    });
    expect(result.current.available).toBe(false);
    await act(async () => result.current.toggle());
    expect(value.current.play).not.toHaveBeenCalled();
  });

  it("reports buffering as playing but not a finished queue", async () => {
    const value = {
      current: player({ current: { id: "2:255", title: "", uri: "" }, isBuffering: true }),
    };
    const { result, rerender } = await renderHook(() => useZikrAudio(kursi), {
      wrapper: wrapperFor(value),
    });
    expect(result.current.playing).toBe(true);

    value.current = player({
      current: { id: "2:255", title: "", uri: "" },
      isPlaying: true,
      isQueueFinished: true,
    });
    await rerender({});
    expect(result.current.playing).toBe(false);
    // A finished queue restarts from the top instead of toggling.
    await act(async () => result.current.toggle());
    expect(value.current.play).toHaveBeenCalledTimes(1);
    expect(value.current.toggle).not.toHaveBeenCalled();
  });

  it("stops only its own recitation", async () => {
    const value = { current: player({ current: { id: "2:255", title: "", uri: "" } }) };
    const { result, rerender } = await renderHook(() => useZikrAudio(kursi), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.stop());
    expect(value.current.stop).toHaveBeenCalledTimes(1);

    value.current = player({ current: { id: "other", title: "", uri: "" } });
    await rerender({});
    await act(async () => result.current.stop());
    expect(value.current.stop).not.toHaveBeenCalled();

    value.current = player();
    await rerender({});
    await act(async () => result.current.stop());
    expect(value.current.stop).not.toHaveBeenCalled();
  });
});

describe("useZikrListAudio edge cases", () => {
  it("ignores rows without audio", async () => {
    const value = { current: player() };
    const { result } = await renderHook(() => useZikrListAudio(), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle(buildZikrItem()));
    expect(value.current.play).not.toHaveBeenCalled();
    expect(result.current.playingId).toBeNull();
  });

  it("replays a finished row with its source link", async () => {
    const value = { current: player() };
    const item = buildZikrItem({ id: "z1", audioUri: "https://example.test/z1.mp3" });
    const { result, rerender } = await renderHook(() => useZikrListAudio("/zikr/morning"), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle(item));
    expect(value.current.play).toHaveBeenLastCalledWith(
      [expect.objectContaining({ id: "z1" })],
      0,
      {
        sourceHref: "/zikr/morning",
      },
    );

    value.current = player({
      current: { id: "z1", title: "", uri: "" },
      isPlaying: true,
      isQueueFinished: true,
    });
    await rerender({});
    expect(result.current.playingId).toBeNull();
    await act(async () => result.current.toggle(item));
    expect(value.current.toggle).not.toHaveBeenCalled();
    expect(value.current.play).toHaveBeenCalledTimes(1);
  });

  it("starts a different row instead of toggling the playing one", async () => {
    const value = { current: player() };
    const first = buildZikrItem({ id: "z1", audioUri: "https://example.test/z1.mp3" });
    const second = buildZikrItem({ id: "z2", audioUri: "https://example.test/z2.mp3" });
    const { result, rerender } = await renderHook(() => useZikrListAudio(), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle(first));
    value.current = player({ current: { id: "z1", title: "", uri: "" }, isBuffering: true });
    await rerender({});
    expect(result.current.playingId).toBe("z1");
    await act(async () => result.current.toggle(second));
    expect(value.current.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "z2" })],
      0,
      undefined,
    );
  });

  it("does not claim a row while something else is in the player", async () => {
    const value = { current: player() };
    const item = buildZikrItem({ id: "z1", audioUri: "https://example.test/z1.mp3" });
    const { result, rerender } = await renderHook(() => useZikrListAudio(), {
      wrapper: wrapperFor(value),
    });
    await act(async () => result.current.toggle(item));
    value.current = player({ current: { id: "other", title: "", uri: "" }, isPlaying: true });
    await rerender({});
    expect(result.current.playingId).toBeNull();
    await act(async () => result.current.toggle(item));
    expect(value.current.play).toHaveBeenCalledTimes(1);
  });
});
