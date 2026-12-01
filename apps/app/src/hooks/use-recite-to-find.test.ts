import { act, renderHook } from "@testing-library/react-native";

import {
  chunkLevel,
  RECITE_MAX_LISTEN_MS,
  RECITE_SETTLE_MS,
  RECITE_SILENCE_STOP_MS,
  RECITE_STOP_FLUSH_MS,
  type ReciteEngineFactory,
  useReciteToFind,
  useReciteToFindAvailability,
} from "@/hooks/use-recite-to-find";
import { enterRecordMode, restorePlaybackMode } from "@/lib/quran-companion/audio/audio-mode";
import type { RecitationEngine } from "@/lib/quran-companion/engine/types";
import { reportPracticeError } from "@/lib/quran-companion/error-codes";
import type { CompanionEvent } from "@/lib/quran-companion/types";
import { claimMicrophone, microphoneOwner } from "@/lib/speech/mic-owner";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { useEnsureListenerLoaded } from "@/stores/quran-listener-store";
import { captureAppStateListener } from "@/test-support/app-state";
import { deferred } from "@/test-support/async";
import { buildRecitationManifest } from "@/test-support/fixtures/quran-companion";
import { setPlatform } from "@/test-support/platform";

jest.mock("@/lib/quran-companion/audio/audio-mode", () => ({
  enterRecordMode: jest.fn(async () => undefined),
  restorePlaybackMode: jest.fn(async () => undefined),
}));
jest.mock("@/lib/quran-companion/audio/capture", () => ({
  useRecitationCapture: () => mockCapture,
}));
jest.mock("@/lib/quran-companion/error-codes", () => ({
  ...jest.requireActual("@/lib/quran-companion/error-codes"),
  reportPracticeError: jest.fn(),
}));
jest.mock("@/lib/quran-companion/engine/tilawa-adapter", () => ({
  createTilawaEngine: (...args: unknown[]) => mockCreateTilawaEngine(...args),
}));
jest.mock("@/lib/quran-companion/engine/tilawa", () => ({
  enginePlatform: { platform: "test" },
}));
jest.mock("@/stores/quran-listener-store", () => ({
  loadInstalledModel: () => mockLoadInstalledModel(),
  useListenerState: () => mockListener,
  useEnsureListenerLoaded: jest.fn(),
}));

type CaptureMock = {
  available: boolean;
  getPermission: jest.Mock;
  requestPermission: jest.Mock;
  start: jest.Mock;
  stop: jest.Mock;
  onChunk?: (pcm: Float32Array) => void;
  onStatus?: (status: { interrupted?: boolean }) => void;
};

function makeCapture(): CaptureMock {
  const capture: CaptureMock = {
    available: true,
    getPermission: jest.fn(async () => "granted"),
    requestPermission: jest.fn(async () => "granted"),
    start: jest.fn(async (onChunk, onStatus) => {
      capture.onChunk = onChunk;
      capture.onStatus = onStatus;
    }),
    stop: jest.fn(async () => undefined),
  };
  return capture;
}

type FakeEngine = RecitationEngine & {
  emit: (event: CompanionEvent) => void;
  fed: Float32Array[];
  start: jest.Mock;
  stop: jest.Mock;
  dispose: jest.Mock;
};

function makeEngine(stopEvents: CompanionEvent[] = []): FakeEngine {
  const listeners = new Set<(event: CompanionEvent) => void>();
  const emit = (event: CompanionEvent) => {
    for (const l of listeners) l(event);
  };
  const engine: FakeEngine = {
    id: "tilawa-zipformer",
    ready: true,
    confirmsMismatches: false,
    fed: [],
    emit,
    start: jest.fn(async () => emit({ type: "started" })),
    feed(pcm) {
      engine.fed.push(pcm);
    },
    stop: jest.fn(async () => {
      for (const e of stopEvents) emit(e);
      emit({ type: "completed" });
    }),
    dispose: jest.fn(async () => listeners.clear()),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    engineWords: () => [],
  };
  return engine;
}

const mockCreateTilawaEngine = jest.fn();
const mockEnginePlatform = { platform: "test" };
let mockCapture: CaptureMock;
let mockListener: { status: string; manifest: unknown };
let mockLoadInstalledModel: jest.Mock;
let engine: FakeEngine;
let createEngine: jest.Mock;
let restorePlatform: () => void = () => {};
const appState = captureAppStateListener();

const MATCH: CompanionEvent = { type: "verseMatch", surah: 2, ayah: 255, confidence: 0.9 };

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const LOUD = new Float32Array(480).fill(0.3);
const QUIET = new Float32Array(480).fill(0.0001);

/** Advance fake time in 200 ms steps, feeding a loud (voiced) chunk at each step. */
async function advanceWithVoice(ms: number, chunk: Float32Array = LOUD) {
  for (let elapsed = 0; elapsed < ms; elapsed += 200) {
    await act(async () => {
      mockCapture.onChunk?.(chunk);
      jest.advanceTimersByTime(Math.min(200, ms - elapsed));
    });
  }
}

async function setup(options: { enabled?: boolean } = {}) {
  const hook = await renderHook(() =>
    useReciteToFind({
      enabled: options.enabled,
      createEngine: createEngine as unknown as ReciteEngineFactory,
    }),
  );
  await flush();
  await flush();
  return hook;
}

type Hook = Awaited<ReturnType<typeof setup>>;

async function toggle(hook: Hook) {
  await act(async () => {
    await hook.result.current.toggle();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCapture = makeCapture();
  mockListener = { status: "ready", manifest: buildRecitationManifest() };
  mockLoadInstalledModel = jest.fn(async () => ({
    manifest: buildRecitationManifest(),
    assets: { json: {} },
  }));
  engine = makeEngine([
    { type: "verseSequence", verses: [{ surah: 2, ayah: 255, confidence: 1 }] },
  ]);
  createEngine = jest.fn(async () => engine);
});

afterEach(() => {
  jest.useRealTimers();
  restorePlatform();
  restorePlatform = () => {};
});

describe("useReciteToFind — engine", () => {
  it("loads the free-recitation engine for the installed listener", async () => {
    const hook = await setup();
    expect(createEngine).toHaveBeenCalledWith("tilawa-zipformer", { json: {} });
    expect(hook.result.current.engineStatus).toBe("ready");
    expect(hook.result.current.canListen).toBe(true);
    expect(hook.result.current.micPermission).toBe("granted");
    await hook.unmount();
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("never loads without the listener, and the mic stays off", async () => {
    mockListener = { status: "not-downloaded", manifest: null };
    const hook = await setup();
    expect(mockLoadInstalledModel).not.toHaveBeenCalled();
    expect(hook.result.current.canListen).toBe(false);
    await toggle(hook);
    expect(mockCapture.start).not.toHaveBeenCalled();
    await hook.unmount();
  });

  it("never loads on TV", async () => {
    restorePlatform = setPlatform({ isTV: true });
    const hook = await setup();
    expect(createEngine).not.toHaveBeenCalled();
    expect(hook.result.current.engineStatus).toBe("idle");
    await hook.unmount();
  });

  it("reports an engine that fails to load", async () => {
    createEngine = jest.fn(async () => {
      throw new Error("bad graph");
    });
    const hook = await setup();
    expect(hook.result.current.engineStatus).toBe("failed");
    expect(hook.result.current.engineError).toBe("engine-init-failed");
    await hook.unmount();
  });
});

describe("useReciteToFind — a take", () => {
  it("claims the mic, streams audio, and lists what the engine heard", async () => {
    const hook = await setup();
    await toggle(hook);
    const { result } = hook;
    expect(microphoneOwner()).toBe("recite-to-find");
    expect(enterRecordMode).toHaveBeenCalled();
    expect(engine.start).toHaveBeenCalledWith({ surah: 1, ayahStart: 1, ayahEnd: 1 }, "tracking");
    expect(result.current.mic).toBe("listening");
    expect(result.current.state.status).toBe("listening");

    const pcm = new Float32Array(480).fill(0.1);
    await act(async () => {
      mockCapture.onChunk?.(pcm);
      engine.emit(MATCH);
    });
    // (The meter itself is covered by `chunkLevel`; the Jest Reanimated mock
    // hands out a new shared value per render, so it cannot be read back here.)
    expect(engine.fed).toEqual([pcm]);
    expect(result.current.state.candidates[0]).toMatchObject({ surah: 2, ayah: 255 });

    await toggle(hook);
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(engine.stop).toHaveBeenCalled();
    expect(restorePlaybackMode).toHaveBeenCalled();
    expect(microphoneOwner()).toBeNull();
    expect(result.current.mic).toBe("idle");
    expect(result.current.state.status).toBe("found");
    await hook.unmount();
  });

  it("ends as nothing when no ayah was heard, and reset clears it", async () => {
    engine = makeEngine();
    const hook = await setup();
    await toggle(hook);
    await toggle(hook);
    expect(hook.result.current.state.status).toBe("nothing");
    await act(async () => hook.result.current.reset());
    expect(hook.result.current.state.status).toBe("idle");
    await hook.unmount();
  });

  it("asks for the mic and shows an error when it is refused", async () => {
    mockCapture.getPermission.mockResolvedValue("undetermined");
    mockCapture.requestPermission.mockResolvedValue("denied");
    const hook = await setup();
    await toggle(hook);
    expect(mockCapture.requestPermission).toHaveBeenCalled();
    expect(mockCapture.start).not.toHaveBeenCalled();
    expect(hook.result.current.micPermission).toBe("denied");
    expect(hook.result.current.state).toMatchObject({ status: "error", error: "mic-denied" });
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });

  it("cleans up when capture cannot start", async () => {
    mockCapture.start.mockRejectedValueOnce(
      Object.assign(new Error("busy"), { code: "mic-unavailable" }),
    );
    const hook = await setup();
    await toggle(hook);
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).toBe("error");
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(restorePlaybackMode).toHaveBeenCalled();
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });

  it("closes the mic when the engine fails mid-take", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => engine.emit({ type: "failed", code: "engine-runtime" }));
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state).toMatchObject({ status: "error", error: "engine-runtime" });
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });
});

describe("useReciteToFind — ending a take on its own", () => {
  it("stops after a pause once an ayah is confirmed", async () => {
    jest.useFakeTimers();
    const hook = await setup();
    await toggle(hook);
    await act(async () => engine.emit(MATCH));
    // The voice keeps going (no silence), but nothing new is heard.
    await advanceWithVoice(RECITE_SETTLE_MS - 100);
    expect(hook.result.current.mic).toBe("listening");
    await advanceWithVoice(200);
    await flush();
    expect(engine.stop).toHaveBeenCalled();
    expect(hook.result.current.state.status).toBe("found");
    await hook.unmount();
  });

  it("stops at the time cap even with nothing found", async () => {
    jest.useFakeTimers();
    engine = makeEngine();
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      jest.advanceTimersByTime(RECITE_MAX_LISTEN_MS + 10);
    });
    await flush();
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).toBe("nothing");
    await hook.unmount();
  });

  it("stops when the app goes to the background", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => appState.emit("background"));
    await flush();
    expect(hook.result.current.mic).toBe("idle");
    expect(mockCapture.stop).toHaveBeenCalled();
    await hook.unmount();
  });

  it("stops when the capture is interrupted (a call)", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => mockCapture.onStatus?.({ interrupted: true }));
    await flush();
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("gives the mic up when another feature claims it", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      await claimMicrophone("dictation", async () => {});
    });
    await flush();
    expect(hook.result.current.mic).toBe("idle");
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(microphoneOwner()).toBe("dictation");
    await hook.unmount();
  });

  it("releases the mic, the stream and the engine on unmount mid-take", async () => {
    const hook = await setup();
    await toggle(hook);
    await hook.unmount();
    await flush();
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(restorePlaybackMode).toHaveBeenCalled();
    expect(engine.dispose).toHaveBeenCalled();
    expect(microphoneOwner()).toBeNull();
  });
});

describe("useReciteToFind — silence and live feedback", () => {
  it("stops after silence once something was heard", async () => {
    jest.useFakeTimers();
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      mockCapture.onChunk?.(LOUD);
      engine.emit({
        type: "verseCandidates",
        candidates: [{ surah: 112, ayah: 1, confidence: 0.7 }],
        stable: false,
        final: false,
      });
    });
    expect(hook.result.current.state.candidates).toHaveLength(1);
    // Quiet room noise is still silence.
    await advanceWithVoice(RECITE_SILENCE_STOP_MS - 300, QUIET);
    expect(hook.result.current.mic).toBe("listening");
    await advanceWithVoice(600, QUIET);
    await flush();
    expect(engine.stop).toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).toBe("found");
    await hook.unmount();
  });

  it("never stops on silence before any candidate", async () => {
    jest.useFakeTimers();
    engine = makeEngine();
    const hook = await setup();
    await toggle(hook);
    await advanceWithVoice(RECITE_SILENCE_STOP_MS * 3, QUIET);
    expect(hook.result.current.mic).toBe("listening");
    expect(engine.stop).not.toHaveBeenCalled();
    await toggle(hook);
    await hook.unmount();
  });

  it("keeps listening while the reciter keeps going", async () => {
    jest.useFakeTimers();
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      engine.emit({
        type: "verseCandidates",
        candidates: [{ surah: 112, ayah: 1, confidence: 0.5 }],
        stable: false,
        final: false,
      });
    });
    await advanceWithVoice(RECITE_SILENCE_STOP_MS * 2);
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("tracks the heard words of the current ayah and exposes the engine words", async () => {
    engine.engineWords = (surah, ayah) =>
      surah === 112 && ayah === 1 ? ["قل", "هو", "الله", "احد"] : [];
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      engine.emit({
        type: "position",
        surah: 112,
        ayah: 1,
        engineWord: 1,
        totalWords: 4,
        matched: [1, 0, 1],
      });
    });
    expect(hook.result.current.state.live).toEqual({
      surah: 112,
      ayah: 1,
      matched: [0, 1],
      totalWords: 4,
    });
    expect(hook.result.current.engineWords(112, 1)).toHaveLength(4);
    await toggle(hook);
    await hook.unmount();
  });
});

describe("useReciteToFind — back-to-back takes", () => {
  it("survives five stop / start cycles and ends each one idle", async () => {
    const hook = await setup();
    for (let take = 1; take <= 5; take++) {
      await toggle(hook);
      expect(hook.result.current.mic).toBe("listening");
      await act(async () => engine.emit(MATCH));
      await toggle(hook);
      expect(hook.result.current.mic).toBe("idle");
      expect(hook.result.current.state.status).toBe("found");
    }
    expect(engine.start).toHaveBeenCalledTimes(5);
    expect(engine.stop).toHaveBeenCalledTimes(5);
    expect(mockCapture.start).toHaveBeenCalledTimes(5);
    expect(enterRecordMode).toHaveBeenCalledTimes(5);
    expect(restorePlaybackMode).toHaveBeenCalledTimes(5);
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });

  it("forces idle when the engine's flush hangs, and the next tap still starts", async () => {
    jest.useFakeTimers();
    let releaseFlush: () => void = () => {};
    engine.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFlush = resolve;
        }),
    );
    const hook = await setup();
    await toggle(hook);
    let stopped = false;
    await act(async () => {
      void hook.result.current.toggle().then(() => {
        stopped = true;
      });
    });
    expect(hook.result.current.mic).toBe("settling");
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    expect(stopped).toBe(true);
    expect(hook.result.current.mic).toBe("idle");
    // The next take waits (bounded) for the stuck flush, then starts.
    let started = false;
    await act(async () => {
      void hook.result.current.toggle().then(() => {
        started = true;
      });
    });
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    await flush();
    expect(started).toBe(true);
    expect(hook.result.current.mic).toBe("listening");
    releaseFlush();
    await toggle(hook);
    await hook.unmount();
  });

  it("a tap while finishing up starts the next take once the stop is done", async () => {
    let releaseFlush: () => void = () => {};
    engine.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFlush = () => {
            engine.emit({ type: "completed" });
            resolve();
          };
        }),
    );
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      void hook.result.current.toggle();
    });
    expect(hook.result.current.mic).toBe("settling");
    let restarted = false;
    await act(async () => {
      void hook.result.current.toggle().then(() => {
        restarted = true;
      });
    });
    // Not yet: the new take never overlaps the old teardown.
    expect(engine.start).toHaveBeenCalledTimes(1);
    await act(async () => releaseFlush());
    await flush();
    await flush();
    expect(restarted).toBe(true);
    expect(engine.start).toHaveBeenCalledTimes(2);
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("drops a previous take's late tail events", async () => {
    jest.useFakeTimers();
    let lateTail: () => void = () => {};
    engine.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          lateTail = () => {
            engine.emit({ type: "verseMatch", surah: 36, ayah: 1, confidence: 1 });
            engine.emit({ type: "completed" });
            resolve();
          };
        }),
    );
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    expect(hook.result.current.mic).toBe("idle");
    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    await flush();
    expect(hook.result.current.mic).toBe("listening");
    // Take 1's flush finally lands, inside take 2: none of it may count.
    await act(async () => lateTail());
    expect(hook.result.current.state.status).toBe("listening");
    expect(hook.result.current.state.candidates).toEqual([]);
    await act(async () => engine.emit(MATCH));
    expect(hook.result.current.state.candidates.map((c) => c.surah)).toEqual([2]);
    await toggle(hook);
    await hook.unmount();
  });

  it("a stop during start backs the start out without leaving record mode on", async () => {
    let releaseStart: () => void = () => {};
    engine.start.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseStart = resolve;
        }),
    );
    const hook = await setup();
    let startDone = false;
    await act(async () => {
      void hook.result.current.toggle().then(() => {
        startDone = true;
      });
    });
    expect(hook.result.current.mic).toBe("starting");
    let stopDone = false;
    await act(async () => {
      void hook.result.current.toggle().then(() => {
        stopDone = true;
      });
    });
    expect(hook.result.current.mic).toBe("settling");
    await act(async () => releaseStart());
    await flush();
    await flush();
    expect(startDone).toBe(true);
    expect(stopDone).toBe(true);
    // Capture never started after the stop, and the audio mode was restored last.
    expect(mockCapture.start).not.toHaveBeenCalled();
    expect(restorePlaybackMode).toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });
});

describe("chunkLevel", () => {
  it("maps silence to 0 and loud audio towards 1", () => {
    expect(chunkLevel(new Float32Array(0))).toBe(0);
    expect(chunkLevel(new Float32Array(100))).toBe(0);
    expect(chunkLevel(new Float32Array(100).fill(0.5))).toBe(1);
    const quiet = chunkLevel(new Float32Array(100).fill(0.01));
    expect(quiet).toBeGreaterThan(0);
    expect(quiet).toBeLessThan(0.5);
  });
});

describe("useReciteToFind — engine lifecycle edges", () => {
  it("loads the Tilawa adapter lazily when no factory is given", async () => {
    mockCreateTilawaEngine.mockResolvedValue(engine);
    const hook = await renderHook(() => useReciteToFind());
    await flush();
    await flush();
    await flush();

    expect(mockCreateTilawaEngine).toHaveBeenCalledWith(
      "tilawa-zipformer",
      { json: {} },
      mockEnginePlatform,
      { freeRecitation: true },
    );
    expect(hook.result.current.engineStatus).toBe("ready");
    await hook.unmount();
  });

  it("stays off when disabled: no engine, no permission check, no words", async () => {
    const hook = await setup({ enabled: false });
    expect(createEngine).not.toHaveBeenCalled();
    expect(mockCapture.getPermission).not.toHaveBeenCalled();
    expect(hook.result.current.micPermission).toBeNull();
    expect(hook.result.current.canListen).toBe(false);
    expect(hook.result.current.engineWords(1, 1)).toEqual([]);
    await hook.unmount();
  });

  it("keeps the engine idle when this device cannot capture audio", async () => {
    mockCapture.available = false;
    const hook = await setup();
    expect(createEngine).not.toHaveBeenCalled();
    expect(hook.result.current.engineStatus).toBe("idle");
    expect(hook.result.current.canListen).toBe(false);
    await hook.unmount();
  });

  it("disposes an engine that finishes loading after unmount", async () => {
    const pending = deferred<FakeEngine>();
    createEngine = jest.fn(() => pending.promise);
    const hook = await setup();
    expect(hook.result.current.engineStatus).toBe("loading");
    await hook.unmount();

    await act(async () => {
      pending.resolve(engine);
      await pending.promise;
    });
    await flush();
    expect(engine.dispose).toHaveBeenCalled();
  });

  it("ignores a load failure that lands after unmount", async () => {
    const pending = deferred<{ manifest: unknown; assets: unknown }>();
    mockLoadInstalledModel = jest.fn(() => pending.promise);
    const hook = await setup();
    await hook.unmount();

    await act(async () => {
      pending.reject(new Error("bad graph"));
      await pending.promise.catch(() => undefined);
    });
    await flush();
    expect(reportPracticeError).not.toHaveBeenCalled();
    expect(createEngine).not.toHaveBeenCalled();
  });

  it("returns no engine words when the engine throws", async () => {
    engine.engineWords = () => {
      throw new Error("index out of range");
    };
    const hook = await setup();
    expect(hook.result.current.engineWords(999, 1)).toEqual([]);
    await hook.unmount();
  });
});

describe("useReciteToFind — stop edges", () => {
  it("a stop with nothing running is a no-op", async () => {
    const hook = await setup();
    await act(async () => {
      await hook.result.current.stop();
    });
    expect(engine.stop).not.toHaveBeenCalled();
    expect(mockCapture.stop).not.toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("joins a stop that is already finishing up", async () => {
    const flushDone = deferred<void>();
    engine.stop.mockImplementationOnce(() => flushDone.promise);
    const hook = await setup();
    await toggle(hook);

    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    await act(async () => {
      first = hook.result.current.stop();
      second = hook.result.current.stop();
    });
    expect(second).toBe(first);
    await act(async () => {
      flushDone.resolve();
      await first;
    });
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("reports an engine flush that fails and still ends idle", async () => {
    const error = new Error("decoder crashed");
    engine.stop.mockRejectedValueOnce(error);
    const hook = await setup();
    await toggle(hook);
    await toggle(hook);

    expect(reportPracticeError).toHaveBeenCalledWith(error, "engine-runtime", "recite-stop");
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("ends the take cleanly when the listener goes away mid-take", async () => {
    engine = makeEngine();
    const hook = await setup();
    await toggle(hook);
    expect(hook.result.current.mic).toBe("listening");

    mockListener = { status: "not-downloaded", manifest: null };
    await hook.rerender({});
    await flush();
    expect(engine.dispose).toHaveBeenCalled();
    expect(hook.result.current.engineStatus).toBe("idle");

    await act(async () => {
      await hook.result.current.stop();
    });
    expect(engine.stop).not.toHaveBeenCalled();
    expect(mockCapture.stop).toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).toBe("nothing");
    await hook.unmount();
  });

  it("drops engine events that arrive between takes", async () => {
    engine = makeEngine();
    const hook = await setup();
    await toggle(hook);
    await toggle(hook);
    expect(hook.result.current.state.status).toBe("nothing");

    await act(async () => engine.emit(MATCH));
    expect(hook.result.current.state.status).toBe("nothing");
    expect(hook.result.current.state.candidates).toEqual([]);
    await hook.unmount();
  });

  it("keeps a late flush from clearing a newer take's settled flush", async () => {
    jest.useFakeTimers();
    let releaseFlush: () => void = () => {};
    engine.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFlush = resolve;
        }),
    );
    const hook = await setup();
    await toggle(hook);
    // Take 1's flush hangs past its bound.
    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    expect(hook.result.current.mic).toBe("idle");

    // Take 2 waits out the stuck flush, then runs and stops normally.
    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      jest.advanceTimersByTime(RECITE_STOP_FLUSH_MS + 50);
    });
    await flush();
    await flush();
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    expect(hook.result.current.mic).toBe("idle");

    // Take 1's flush lands only now.
    await act(async () => releaseFlush());
    await flush();

    // Take 3 starts at once: nothing is left to wait for.
    await toggle(hook);
    expect(engine.start).toHaveBeenCalledTimes(3);
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("still finishes the stop when the in-flight start rejects", async () => {
    const recordMode = deferred<void>();
    jest.mocked(enterRecordMode).mockImplementationOnce(() => recordMode.promise);
    const hook = await setup();

    let startError: unknown;
    await act(async () => {
      void hook.result.current.toggle().catch((error: unknown) => {
        startError = error;
      });
    });
    expect(hook.result.current.mic).toBe("starting");
    let stopped = false;
    await act(async () => {
      void hook.result.current.stop().then(() => {
        stopped = true;
      });
    });
    const error = new Error("audio session lost");
    await act(async () => {
      recordMode.reject(error);
    });
    await flush();
    await flush();

    expect(startError).toBe(error);
    expect(stopped).toBe(true);
    expect(engine.start).not.toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });
});

describe("useReciteToFind — start edges", () => {
  it("joins a start that is already waiting on the previous stop", async () => {
    let releaseFlush: () => void = () => {};
    engine.stop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFlush = () => {
            engine.emit({ type: "completed" });
            resolve();
          };
        }),
    );
    const hook = await setup();
    await toggle(hook);
    await act(async () => {
      void hook.result.current.toggle();
    });
    expect(hook.result.current.mic).toBe("settling");

    await act(async () => {
      void hook.result.current.toggle();
      void hook.result.current.toggle();
    });
    await act(async () => releaseFlush());
    await flush();
    await flush();

    expect(engine.start).toHaveBeenCalledTimes(2);
    expect(mockCapture.start).toHaveBeenCalledTimes(2);
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("backs out when stopped while another feature hands the mic over", async () => {
    const handover = deferred<void>();
    await claimMicrophone("dictation", () => handover.promise);
    const hook = await setup();

    await act(async () => {
      void hook.result.current.toggle();
    });
    expect(hook.result.current.mic).toBe("starting");
    await act(async () => {
      void hook.result.current.stop();
    });
    await act(async () => handover.resolve());
    await flush();
    await flush();

    expect(enterRecordMode).not.toHaveBeenCalled();
    expect(engine.start).not.toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    expect(microphoneOwner()).toBeNull();
    await hook.unmount();
  });

  it("backs out when stopped while entering record mode", async () => {
    const recordMode = deferred<void>();
    jest.mocked(enterRecordMode).mockImplementationOnce(() => recordMode.promise);
    const hook = await setup();

    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      void hook.result.current.stop();
    });
    await act(async () => recordMode.resolve());
    await flush();
    await flush();

    expect(engine.start).not.toHaveBeenCalled();
    expect(mockCapture.start).not.toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("backs out when stopped while capture is starting", async () => {
    const captureStarted = deferred<void>();
    mockCapture.start.mockImplementationOnce(() => captureStarted.promise);
    const hook = await setup();

    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      void hook.result.current.stop();
    });
    await act(async () => captureStarted.resolve());
    await flush();
    await flush();

    expect(mockCapture.start).toHaveBeenCalledTimes(1);
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).toBe("found");
    await hook.unmount();
  });

  it("does not report a capture failure that lands after a stop", async () => {
    const captureStarted = deferred<void>();
    mockCapture.start.mockImplementationOnce(() => captureStarted.promise);
    const hook = await setup();

    await act(async () => {
      void hook.result.current.toggle();
    });
    await act(async () => {
      void hook.result.current.stop();
    });
    await act(async () => {
      captureStarted.reject(new Error("device busy"));
    });
    await flush();
    await flush();

    expect(reportPracticeError).not.toHaveBeenCalled();
    expect(hook.result.current.mic).toBe("idle");
    expect(hook.result.current.state.status).not.toBe("error");
    await hook.unmount();
  });

  it("marks the mic as denied when capture is refused at start", async () => {
    mockCapture.start.mockRejectedValueOnce(new Error("NotAllowedError: permission denied"));
    const hook = await setup();
    await toggle(hook);

    expect(hook.result.current.micPermission).toBe("denied");
    expect(hook.result.current.state).toMatchObject({ status: "error", error: "mic-denied" });
    expect(reportPracticeError).toHaveBeenCalledWith(
      expect.any(Error),
      "mic-denied",
      "recite-start",
    );
    expect(hook.result.current.mic).toBe("idle");
    await hook.unmount();
  });

  it("keeps listening on a status update that is not an interruption", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => mockCapture.onStatus?.({}));
    await flush();
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("keeps listening when the app reports it is active", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => appState.emit("active"));
    await flush();
    expect(hook.result.current.mic).toBe("listening");
    await toggle(hook);
    await hook.unmount();
  });

  it("ignores reset while a take is running", async () => {
    const hook = await setup();
    await toggle(hook);
    await act(async () => engine.emit(MATCH));
    await act(async () => hook.result.current.reset());
    expect(hook.result.current.state.status).toBe("listening");
    expect(hook.result.current.state.candidates).toHaveLength(1);
    await toggle(hook);
    await hook.unmount();
  });
});

describe("useReciteToFindAvailability", () => {
  const pristine = quranCompanionPrefsStore.getState();
  const ensureListener = jest.mocked(useEnsureListenerLoaded);
  let load: jest.Mock;

  beforeEach(() => {
    load = jest.fn(async () => undefined);
    quranCompanionPrefsStore.setState({ isReady: false, load });
  });
  // The hook is still mounted here (RNTL unmounts after this hook): restore in act.
  afterEach(async () => {
    await act(async () => quranCompanionPrefsStore.setState(pristine, true));
  });

  it("loads practice prefs and the listener where Recite can be offered", async () => {
    const { prefs } = quranCompanionPrefsStore.getState();
    const { result } = await renderHook(() => useReciteToFindAvailability());

    expect(load).toHaveBeenCalledTimes(1);
    expect(ensureListener).toHaveBeenLastCalledWith(prefs.engineChoice, false);
    expect(result.current).toEqual({
      available: true,
      listener: mockListener,
      engineChoice: prefs.engineChoice,
      wifiOnlyDownload: prefs.wifiOnlyDownload,
    });

    await act(async () => quranCompanionPrefsStore.setState({ isReady: true }));
    expect(ensureListener).toHaveBeenLastCalledWith(prefs.engineChoice, true);
  });

  it("does not reload prefs that are already loaded", async () => {
    quranCompanionPrefsStore.setState({ isReady: true });
    await renderHook(() => useReciteToFindAvailability());
    expect(load).not.toHaveBeenCalled();
  });

  it("is unavailable once the listener reports this runtime unsupported", async () => {
    mockListener = { status: "unsupported", manifest: null };
    const { result } = await renderHook(() => useReciteToFindAvailability());
    expect(result.current.available).toBe(false);
  });

  it("never loads anything on TV", async () => {
    restorePlatform = setPlatform({ isTV: true });
    quranCompanionPrefsStore.setState({ isReady: true });
    const { result } = await renderHook(() => useReciteToFindAvailability());

    expect(load).not.toHaveBeenCalled();
    expect(ensureListener).toHaveBeenLastCalledWith(expect.anything(), false);
    expect(result.current.available).toBe(false);
  });
});
