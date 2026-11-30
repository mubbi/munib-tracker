import type { QuranWord } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";
import { useAudioFollowAlong } from "@/components/quran/surah-reader/use-audio-follow-along";
import { captureAnimationFrames } from "@/test-support/animation-frames";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);

const mockSegments: { data: Array<[number, number, number]> | undefined } = { data: undefined };
const mockUseAyahWordSegments = jest.fn(
  (_id: number | null, _surah: number, _ayah: number | null, _enabled: boolean) => mockSegments,
);
jest.mock("@/hooks/use-quran", () => ({
  useAyahWordSegments: (id: number | null, surah: number, ayah: number | null, enabled: boolean) =>
    mockUseAyahWordSegments(id, surah, ayah, enabled),
}));

const words = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ position: i + 1 }) as unknown as QuranWord);

type Props = Parameters<typeof useAudioFollowAlong>[0];

function props(overrides: Partial<Props> = {}): Props {
  return {
    surahNumber: 2,
    playingAyahNumber: 1,
    showWordByWord: true,
    reciterDir: "Alafasy_128kbps",
    wordByWordByAyah: { "1": words(4) },
    ...overrides,
  };
}

async function setup(overrides: Partial<Props> = {}) {
  return renderHook((p: Props) => useAudioFollowAlong(p), { initialProps: props(overrides) });
}

describe("useAudioFollowAlong", () => {
  let frames: ReturnType<typeof captureAnimationFrames>;

  beforeEach(() => {
    resetAudioPlayerMock();
    mockSegments.data = undefined;
    mockUseAyahWordSegments.mockClear();
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(0);
    frames = captureAnimationFrames();
  });
  afterEach(() => jest.restoreAllMocks());

  it("tracks the previously playing ayah for the TV focus tracker", async () => {
    const { result, rerender } = await setup({ playingAyahNumber: 3 });
    expect(result.current.ayahFocusRef.current).toEqual({ focused: null, prevPlaying: 3 });
    await rerender(props({ playingAyahNumber: null }));
    expect(result.current.ayahFocusRef.current.prevPlaying).toBeNull();
  });

  it("only fetches word segments in word-by-word view with a playing ayah", async () => {
    const { rerender } = await setup();
    expect(mockUseAyahWordSegments).toHaveBeenLastCalledWith(expect.any(Number), 2, 1, true);
    await rerender(props({ showWordByWord: false }));
    expect(mockUseAyahWordSegments).toHaveBeenLastCalledWith(expect.any(Number), 2, 1, false);
    await rerender(props({ playingAyahNumber: null }));
    expect(mockUseAyahWordSegments).toHaveBeenLastCalledWith(expect.any(Number), 2, null, false);
  });

  it.each([
    ["word-by-word is off", { showWordByWord: false }],
    ["nothing is playing", { playingAyahNumber: null }],
  ])("has no active word when %s", async (_label, overrides) => {
    mockAudioPlayer.isPlaying = true;
    const { result } = await setup(overrides);
    expect(result.current.activeWordIndex).toBeNull();
    expect(frames.frames).toHaveLength(0);
  });

  it("has no active word while paused", async () => {
    const { result } = await setup();
    expect(result.current.activeWordIndex).toBeNull();
    expect(frames.frames).toHaveLength(0);
  });

  it("has no active word without timings or words for the ayah", async () => {
    mockAudioPlayer.isPlaying = true;
    const { result } = await setup({ wordByWordByAyah: {} });
    expect(result.current.activeWordIndex).toBeNull();
    expect(frames.frames).toHaveLength(0);
  });

  it("follows real per-word timings", async () => {
    mockAudioPlayer.isPlaying = true;
    mockAudioPlayer.current = { id: "2:1" };
    mockSegments.data = [
      [1, 0, 500],
      [2, 500, 1000],
    ];
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(0.7);
    const { result } = await setup({ wordByWordByAyah: {} });
    await frames.flush(16);
    expect(result.current.activeWordIndex).toBe(1);
    // Same word on the next frame keeps the state.
    await frames.flush(32);
    expect(result.current.activeWordIndex).toBe(1);
  });

  it("splits the player duration proportionally without timings", async () => {
    mockAudioPlayer.isPlaying = true;
    mockAudioPlayer.duration = 8;
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(5);
    const { result } = await setup();
    await frames.flush(16);
    expect(result.current.activeWordIndex).toBe(2);
  });

  it("falls back to the queued track duration when the player has none", async () => {
    mockAudioPlayer.isPlaying = true;
    mockAudioPlayer.current = { id: "2:1" };
    mockAudioPlayer.trackDurations = { "2:1": 4 };
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(3.5);
    const { result } = await setup();
    await frames.flush(16);
    expect(result.current.activeWordIndex).toBe(3);
  });

  it("stays unresolved with no known duration for an unnamed track", async () => {
    mockAudioPlayer.isPlaying = true;
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(1);
    const { result } = await setup();
    await frames.flush(16);
    expect(result.current.activeWordIndex).toBeNull();
  });

  it("stops ticking once the effect is torn down", async () => {
    mockAudioPlayer.isPlaying = true;
    mockAudioPlayer.duration = 8;
    mockAudioPlayer.readPlaybackSeconds.mockReturnValue(1);
    const { result, rerender } = await setup();
    const pending = frames.frames.shift();
    if (!pending) throw new Error("no frame queued");
    await rerender(props({ showWordByWord: false }));
    expect(globalThis.cancelAnimationFrame).toHaveBeenCalled();
    mockAudioPlayer.readPlaybackSeconds.mockClear();
    // A stale frame from the old loop is ignored.
    await act(async () => pending(16));
    expect(mockAudioPlayer.readPlaybackSeconds).not.toHaveBeenCalled();
    expect(result.current.activeWordIndex).toBeNull();
  });
});
