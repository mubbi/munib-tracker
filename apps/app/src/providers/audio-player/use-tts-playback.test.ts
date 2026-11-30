import { act, renderHook } from "@testing-library/react-native";

import { captureAppException } from "@/lib/sentry";
import { canPauseTts, pauseTts, resumeTts, speak, stopTts } from "@/lib/tts";
import { estimateTtsDurationSeconds } from "@/lib/tts-audio-tracks";
import type { AudioTrack } from "@/providers/audio-player-types";

import { type PlayIndexFn, useTtsPlayback } from "./use-tts-playback";

jest.mock("@/lib/tts", () => ({
  canPauseTts: jest.fn(() => true),
  pauseTts: jest.fn(async () => undefined),
  resumeTts: jest.fn(async () => undefined),
  stopTts: jest.fn(async () => undefined),
  speak: jest.fn(async () => undefined),
  playerRateToSpeechRate: (rate: number) => rate,
}));

jest.mock("@/lib/sentry", () => ({
  ...jest.requireActual("@/lib/sentry"),
  captureAppException: jest.fn(),
}));

const mockCanPause = canPauseTts as jest.Mock;
const mockPause = pauseTts as jest.Mock;
const mockResume = resumeTts as jest.Mock;
const mockStop = stopTts as jest.Mock;
const mockSpeak = speak as jest.Mock;
const mockCapture = captureAppException as jest.Mock;

const TEXT = "In the name of Allah, the Most Gracious, the Most Merciful.";

function ttsTrack(id = "t1", text = TEXT): AudioTrack {
  return {
    id,
    title: id,
    uri: "",
    ttsPlayback: { text, lang: "en-US", voice: "v1" },
  } as AudioTrack;
}

function setup({
  queue = [ttsTrack()],
  durations = {} as Record<string, number>,
  paused = false,
  rate = 1,
} = {}) {
  const deps = {
    queueRef: { current: queue },
    indexRef: { current: 0 },
    userPausedRef: { current: paused },
    setUserPaused: jest.fn(),
    trackDurationsRef: { current: durations },
    rateRef: { current: rate },
    pendingSeekRef: { current: null as number | null },
    playIndexRef: { current: jest.fn() as jest.MockedFunction<PlayIndexFn> },
  };
  const hook = renderHook(() => useTtsPlayback(deps));
  return { deps, hook };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 10, 30, 12) });
  jest.clearAllMocks();
  mockCanPause.mockReturnValue(true);
  mockSpeak.mockResolvedValue(undefined);
  mockStop.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

/** Flushes the async speak chain (stopTts → speak) under fake timers. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("synthetic clock", () => {
  it("starts playing, ticks forward and clears", async () => {
    const { deps, hook } = setup({ paused: true });
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(2, 10));
    expect(result.current.ttsClock).toEqual({ position: 2, duration: 10 });
    expect(deps.userPausedRef.current).toBe(false);
    expect(deps.setUserPaused).toHaveBeenCalledWith(false);

    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    expect(result.current.ttsClock).toEqual({ position: 3, duration: 10 });
    expect(result.current.readTtsSeconds()).toBe(3);

    await act(async () => result.current.clearTtsClock());
    expect(result.current.ttsClock).toBeNull();
    expect(result.current.readTtsSeconds()).toBe(0);
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    expect(result.current.ttsClock).toBeNull();
  });

  it("the tick holds still while paused", async () => {
    const { deps, hook } = setup();
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(0, 10));
    deps.userPausedRef.current = true;
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    expect(result.current.ttsClock).toEqual({ position: 0, duration: 10 });
  });

  it("restarting the clock replaces the previous tick", async () => {
    const { hook } = setup();
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(0, 10));
    await act(async () => result.current.startTtsClock(5, 20));
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(result.current.ttsClock).toEqual({ position: 5.4, duration: 20 });
  });
});

describe("speakTtsSlice", () => {
  it("speaks with the voice and rate, then finishes the slice", async () => {
    const { hook } = setup({ rate: 1.5 });
    const { result } = await hook;
    const onFinish = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("Hello", ttsTrack().ttsPlayback as never, 8, onFinish),
    );
    await flush();
    expect(mockStop).toHaveBeenCalled();
    const options = mockSpeak.mock.calls[0]?.[1] as {
      lang: string;
      voice: string;
      rate: number;
      onDone: () => void;
      onError: () => void;
    };
    expect(mockSpeak.mock.calls[0]?.[0]).toBe("Hello");
    expect(options).toMatchObject({ lang: "en-US", voice: "v1", rate: 1.5 });
    await act(async () => options.onDone());
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(result.current.ttsClock).toEqual({ position: 8, duration: 8 });
  });

  it("does not finish when the speech ends while paused", async () => {
    const { deps, hook } = setup();
    const { result } = await hook;
    const onFinish = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("Hello", ttsTrack().ttsPlayback as never, 8, onFinish),
    );
    await flush();
    deps.userPausedRef.current = true;
    const options = mockSpeak.mock.calls[0]?.[1] as { onDone: () => void };
    await act(async () => options.onDone());
    expect(onFinish).not.toHaveBeenCalled();
  });

  it("moves on after a speech error", async () => {
    const { hook } = setup();
    const { result } = await hook;
    const onFinish = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("Hello", ttsTrack().ttsPlayback as never, 8, onFinish),
    );
    await flush();
    const options = mockSpeak.mock.calls[0]?.[1] as { onError: () => void };
    await act(async () => options.onError());
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("ignores callbacks and the speak call of a superseded slice", async () => {
    let releaseStop: () => void = () => undefined;
    mockStop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseStop = resolve;
        }),
    );
    const { hook } = setup();
    const { result } = await hook;
    const first = jest.fn();
    const second = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("First", ttsTrack().ttsPlayback as never, 8, first),
    );
    await act(async () =>
      result.current.speakTtsSlice("Second", ttsTrack().ttsPlayback as never, 8, second),
    );
    await flush();
    releaseStop();
    await flush();
    // Only the newer slice was spoken.
    expect(mockSpeak.mock.calls.map(([text]) => text)).toEqual(["Second"]);

    // A clock reset supersedes the remaining slice's callbacks too.
    const options = mockSpeak.mock.calls[0]?.[1] as { onDone: () => void; onError: () => void };
    await act(async () => result.current.clearTtsClock());
    await act(async () => {
      options.onDone();
      options.onError();
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it("reports a speak failure and finishes the slice", async () => {
    const failure = new Error("speech engine gone");
    mockSpeak.mockRejectedValueOnce(failure);
    const { hook } = setup();
    const { result } = await hook;
    const onFinish = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("Hello", ttsTrack().ttsPlayback as never, 8, onFinish),
    );
    await flush();
    expect(mockCapture).toHaveBeenCalledWith(failure, {
      tags: { area: "audio", phase: "tts-speak" },
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it("a failure of a superseded slice is reported but does not finish it", async () => {
    let rejectStop: (error: Error) => void = () => undefined;
    mockStop.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStop = reject;
        }),
    );
    const { hook } = setup();
    const { result } = await hook;
    const onFinish = jest.fn();
    await act(async () =>
      result.current.speakTtsSlice("Hello", ttsTrack().ttsPlayback as never, 8, onFinish),
    );
    await act(async () => result.current.clearTtsClock());
    rejectStop(new Error("late"));
    await flush();
    expect(mockCapture).toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
  });
});

describe("toggleTts", () => {
  it("pauses at the live clock position and resumes in place where speech can pause", async () => {
    const { deps, hook } = setup();
    const { result } = await hook;
    const track = ttsTrack();
    await act(async () => result.current.startTtsClock(0, 10));
    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });
    await act(async () => result.current.toggleTts(track));
    expect(deps.userPausedRef.current).toBe(true);
    expect(deps.setUserPaused).toHaveBeenLastCalledWith(true);
    expect(mockPause).toHaveBeenCalled();
    expect(result.current.ttsClock).toEqual({ position: 2, duration: 10 });

    await act(async () => result.current.toggleTts(track));
    expect(deps.userPausedRef.current).toBe(false);
    expect(mockResume).toHaveBeenCalled();
    expect(deps.playIndexRef.current).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    expect(result.current.ttsClock).toEqual({ position: 3, duration: 10 });
  });

  it("stops and restarts from the paused position where speech cannot pause", async () => {
    mockCanPause.mockReturnValue(false);
    const { deps, hook } = setup({ durations: { t1: 12 } });
    const { result } = await hook;
    const track = ttsTrack();
    // Not started yet: the paused position (0) is the clock; the duration comes from the store.
    await act(async () => result.current.toggleTts(track));
    expect(mockStop).toHaveBeenCalled();
    expect(result.current.ttsClock).toEqual({ position: 0, duration: 12 });

    await act(async () => result.current.toggleTts(track));
    expect(mockResume).not.toHaveBeenCalled();
    expect(deps.pendingSeekRef.current).toBe(0);
    expect(deps.playIndexRef.current).toHaveBeenCalledWith(deps.queueRef.current, 0, false);
  });

  it("pausing a track with no known duration clears the clock", async () => {
    const { hook } = setup();
    const { result } = await hook;
    await act(async () => result.current.toggleTts(ttsTrack()));
    expect(result.current.ttsClock).toBeNull();
  });
});

describe("seekTts", () => {
  it("restarts the slice at the clamped position while playing", async () => {
    const { deps, hook } = setup({ durations: { t1: 10 } });
    const { result } = await hook;
    await act(async () => result.current.seekTts(ttsTrack(), 25));
    expect(deps.pendingSeekRef.current).toBe(10);
    expect(deps.playIndexRef.current).toHaveBeenCalledWith(deps.queueRef.current, 0, false);
  });

  it("moves the paused clock without speaking (estimated duration, clamped at 0)", async () => {
    const { deps, hook } = setup({ paused: true, rate: 1 });
    const { result } = await hook;
    const track = ttsTrack();
    const estimate = estimateTtsDurationSeconds(TEXT, 1);
    await act(async () => result.current.seekTts(track, -4));
    expect(result.current.ttsClock).toEqual({ position: 0, duration: estimate });
    await act(async () => result.current.seekTts(track, 2));
    expect(result.current.ttsClock).toEqual({ position: 2, duration: estimate });
    expect(deps.playIndexRef.current).not.toHaveBeenCalled();
    // A later resume restarts from the sought position (speech can't jump in place).
    await act(async () => result.current.toggleTts(track));
    expect(mockResume).not.toHaveBeenCalled();
    expect(deps.pendingSeekRef.current).toBe(2);
  });

  it("a track without speech text seeks within a zero-length clock", async () => {
    const { deps, hook } = setup({ paused: true });
    const { result } = await hook;
    await act(async () =>
      result.current.seekTts({ id: "x", title: "x", uri: "" } as AudioTrack, 5),
    );
    expect(result.current.ttsClock).toEqual({ position: 0, duration: 0 });
    expect(deps.pendingSeekRef.current).toBeNull();
  });
});

describe("restartTtsAtRate", () => {
  it("re-speaks the current slice from the clock position at the new rate", async () => {
    const { deps, hook } = setup({ queue: [ttsTrack("t1", TEXT.repeat(4))] });
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(1, 30));
    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });
    await act(async () => result.current.restartTtsAtRate(2));
    expect(deps.pendingSeekRef.current).toBe(3);
    expect(deps.playIndexRef.current).toHaveBeenCalledWith(deps.queueRef.current, 0, false);
  });

  it("uses the stored duration when known", async () => {
    const { deps, hook } = setup({ durations: { t1: 2 } });
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(1, 30));
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await act(async () => result.current.restartTtsAtRate(2));
    expect(deps.pendingSeekRef.current).toBe(2);
  });

  it("does nothing while paused or for a non-TTS track", async () => {
    const paused = setup({ paused: true });
    const { result } = await paused.hook;
    await act(async () => result.current.restartTtsAtRate(2));
    expect(paused.deps.playIndexRef.current).not.toHaveBeenCalled();

    const plain = setup({ queue: [{ id: "a", title: "a", uri: "https://x/a.mp3" } as AudioTrack] });
    const plainHook = await plain.hook;
    await act(async () => plainHook.result.current.restartTtsAtRate(2));
    expect(plain.deps.playIndexRef.current).not.toHaveBeenCalled();
  });
});

describe("restartTtsForVoice", () => {
  it("re-speaks the new queue's slice from the live position", async () => {
    const { deps, hook } = setup({ durations: { t1: 30 } });
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(0, 30));
    await act(async () => {
      jest.advanceTimersByTime(4_000);
    });
    const nextQueue = [ttsTrack("t1", "Another voice")];
    await act(async () => result.current.restartTtsForVoice(nextQueue));
    expect(deps.pendingSeekRef.current).toBe(4);
    expect(deps.playIndexRef.current).toHaveBeenCalledWith(nextQueue, 0, false);
  });

  it("holds the paused position (estimated duration) without speaking", async () => {
    const { deps, hook } = setup({ paused: true });
    const { result } = await hook;
    await act(async () => result.current.restartTtsForVoice([ttsTrack()]));
    expect(result.current.ttsClock).toEqual({
      position: 0,
      duration: estimateTtsDurationSeconds(TEXT, 1),
    });
    expect(deps.playIndexRef.current).not.toHaveBeenCalled();
  });

  it("clears the clock while paused when the stored duration is zero", async () => {
    const { deps, hook } = setup({ paused: true, durations: { t1: 0 } });
    const { result } = await hook;
    await act(async () => result.current.startTtsClock(0, 5));
    deps.userPausedRef.current = true;
    await act(async () => result.current.restartTtsForVoice([ttsTrack()]));
    expect(result.current.ttsClock).toBeNull();
    expect(deps.playIndexRef.current).not.toHaveBeenCalled();
  });

  it("ignores a queue whose current track has no speech", async () => {
    const { deps, hook } = setup();
    const { result } = await hook;
    await act(async () =>
      result.current.restartTtsForVoice([{ id: "a", title: "a", uri: "" } as AudioTrack]),
    );
    expect(deps.playIndexRef.current).not.toHaveBeenCalled();
  });
});

describe("unmount", () => {
  it("stops the tick", async () => {
    const { hook } = setup();
    const { result, unmount } = await hook;
    await act(async () => result.current.startTtsClock(0, 10));
    const clear = jest.spyOn(globalThis, "clearInterval");
    await act(async () => unmount());
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
  });

  it("has no tick to stop when the clock never started", async () => {
    const { hook } = setup();
    const { unmount } = await hook;
    const clear = jest.spyOn(globalThis, "clearInterval");
    await act(async () => unmount());
    expect(clear).not.toHaveBeenCalled();
    clear.mockRestore();
  });
});
