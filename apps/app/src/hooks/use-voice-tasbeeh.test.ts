import { act, renderHook } from "@testing-library/react-native";

import type { VoicePipelineOptions } from "@/lib/tasbeeh-voice/pipeline";
import { SOMETHING_ELSE, type VoiceZikr } from "@/lib/tasbeeh-voice/voice-zikr";
import { tasbeehVoiceTemplatesStore } from "@/stores/tasbeeh-voice-templates-store";
import { captureAppStateListener } from "@/test-support/app-state";
import { syntheticPhrase, withPauses } from "@/test-support/tasbeeh-voice";

import { NO_VOICE, RETEACH_NUDGE_AFTER, useVoiceTasbeeh } from "./use-voice-tasbeeh";
import { useVoiceTasbeehSteps } from "./use-voice-tasbeeh-steps";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: jest.fn(() => Promise.resolve()),
  deactivateKeepAwake: jest.fn(() => Promise.resolve()),
}));
jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(() => Promise.resolve({ type: "WIFI" })),
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET" },
}));

const mockCapture = {
  available: true,
  getPermission: jest.fn(() => Promise.resolve("granted")),
  requestPermission: jest.fn(() => Promise.resolve("granted")),
  start: jest.fn(),
  stop: jest.fn(),
};
jest.mock("@/lib/quran-companion/audio/capture", () => ({
  useRecitationCapture: () => mockCapture,
}));
let mockUsesModel = true;
jest.mock("@/lib/tasbeeh-voice/mode", () => ({
  ...jest.requireActual("@/lib/tasbeeh-voice/mode"),
  usesModel: () => mockUsesModel,
}));
let mockPlatformAvailable = true;
jest.mock("@/lib/tasbeeh-voice/availability", () => ({
  isVoiceTasbeehPlatformAvailable: () => mockPlatformAvailable,
  isVoiceTasbeehAvailable: (zikr: unknown) => zikr != null,
}));

const mockPipeline = { mute: jest.fn(), stop: jest.fn(() => Promise.resolve()) };
let pipelineOptions: VoicePipelineOptions | null = null;
const pipelineModes: string[] = [];
jest.mock("@/lib/tasbeeh-voice/pipeline", () => ({
  startVoicePipeline: jest.fn((options: VoicePipelineOptions) => {
    pipelineOptions = options;
    pipelineModes.push(options.mode);
    return Promise.resolve(mockPipeline);
  }),
}));

/** A catalog zikr counter (SubhanAllah) — the spotter phrase applies when the model ships. */
const SUBHANALLAH: VoiceZikr = {
  key: "zikr:after_prayer-tasbih",
  label: "SubhanAllah",
  entry: null,
  phrase: "subhanallah",
};

// Imported after the mocks so the store sees them.
const { quranListenerStore } =
  require("@/stores/quran-listener-store") as typeof import("@/stores/quran-listener-store");
const { RECITATION_MODELS } =
  require("@/constants/recitation-models") as typeof import("@/constants/recitation-models");

const appState = captureAppStateListener();

function installModel() {
  const spec = RECITATION_MODELS["tilawa-fastconformer"];
  quranListenerStore.setState({
    isReady: true,
    listener: {
      status: "ready",
      engine: "tilawa-fastconformer",
      manifest: {
        engine: "tilawa-fastconformer",
        version: spec.version,
        files: [],
        downloadedAt: "2026-11-23T00:00:00.000Z",
      },
      bytesDone: 0,
      bytesTotal: 0,
      error: null,
    },
  });
}

async function setup(atLimit = false, zikr: VoiceZikr = SUBHANALLAH) {
  const onVoiceCount = jest.fn();
  const onAutoStop = jest.fn();
  const view = await renderHook(
    (props: { atLimit: boolean }) =>
      useVoiceTasbeeh({ zikr, atLimit: props.atLimit, onVoiceCount, onAutoStop }),
    { initialProps: { atLimit } },
  );
  return { ...view, onVoiceCount, onAutoStop };
}

const hit = { startMs: 0, endMs: 600, score: -0.1 };

beforeEach(async () => {
  mockUsesModel = true;
  mockPlatformAvailable = true;
  pipelineOptions = null;
  pipelineModes.length = 0;
  jest.clearAllMocks();
  installModel();
  await tasbeehVoiceTemplatesStore.getState().forget();
});

/** One teaching burst: the same synthetic "zikr" at a slightly different pace. */
const take = (stretch: number) => withPauses([syntheticPhrase(["a", "i", "u", "e"], { stretch })]);

describe("useVoiceTasbeeh", () => {
  it("asks for the model first when FastConformer is not installed", async () => {
    quranListenerStore.setState({
      listener: {
        ...quranListenerStore.getState().listener,
        manifest: null,
        status: "not-downloaded",
      },
    });
    const { result } = await setup();
    let outcome = "";
    await act(async () => {
      outcome = await result.current.start();
    });
    expect(outcome).toBe("needs-model");
    expect(pipelineOptions).toBeNull();
  });

  it("needs no model in the pause-count fallback (D24)", async () => {
    mockUsesModel = false;
    quranListenerStore.setState({
      listener: {
        ...quranListenerStore.getState().listener,
        manifest: null,
        status: "not-downloaded",
      },
    });
    const { result } = await setup();
    expect(result.current.modelStatus).toBe("ready");
    let outcome = "";
    await act(async () => {
      outcome = await result.current.start();
    });
    expect(outcome).toBe("started");
  });

  it("asks for the microphone before listening", async () => {
    mockCapture.getPermission
      .mockResolvedValueOnce("granted")
      .mockResolvedValueOnce("undetermined");
    const { result } = await setup();
    let outcome = "";
    await act(async () => {
      outcome = await result.current.start();
    });
    expect(outcome).toBe("needs-permission");
  });

  it("counts exactly once per recognised phrase through the shell's path", async () => {
    const { result, onVoiceCount } = await setup();
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.listening).toBe(true);
    await act(async () => {
      pipelineOptions?.onHit(hit);
      pipelineOptions?.onHit({ ...hit, startMs: 700, endMs: 1300 });
    });
    expect(onVoiceCount).toHaveBeenCalledTimes(2);
    expect(result.current.flashKey).toBe(2);
  });

  it("never counts past the target: a hit at the limit turns the mic off", async () => {
    const { result, rerender, onVoiceCount } = await setup();
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      rerender({ atLimit: true });
    });
    await act(async () => {
      pipelineOptions?.onHit(hit);
    });
    expect(onVoiceCount).not.toHaveBeenCalled();
    expect(mockPipeline.stop).toHaveBeenCalled();
    expect(result.current.session.stopReason).toBe("target");
  });

  it("stops when the app goes to the background (no background microphone)", async () => {
    const { result, onAutoStop } = await setup();
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      appState.emit("background");
    });
    expect(mockPipeline.stop).toHaveBeenCalled();
    expect(result.current.session.stopReason).toBe("background");
    expect(onAutoStop).toHaveBeenCalledWith("background", null);
  });

  it("stops on an audio interruption", async () => {
    const { result } = await setup();
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      pipelineOptions?.onInterrupted();
    });
    expect(result.current.session.stopReason).toBe("interrupted");
  });

  it("mutes the spotter while the shell speaks to a screen reader", async () => {
    const { result, onVoiceCount } = await setup();
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      result.current.muteFor(1800);
      pipelineOptions?.onHit(hit);
    });
    expect(mockPipeline.mute).toHaveBeenCalledWith(1800);
    expect(onVoiceCount).not.toHaveBeenCalled();
  });

  it("releases everything when the screen is left", async () => {
    const { result, unmount } = await setup();
    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      unmount();
    });
    expect(mockPipeline.stop).toHaveBeenCalled();
  });

  it("teaches a zikr from three samples, keeps only its pattern, then counts by it (D48–D50)", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    expect(result.current.taught).toBe(false);
    await act(async () => {
      expect(await result.current.startTeaching()).toBe("started");
    });
    expect(pipelineOptions?.mode).toBe("teach");
    expect(result.current.teach.status).toBe("recording");
    await act(async () => {
      pipelineOptions?.onSample?.(take(1));
    });
    expect(result.current.teach.accepted).toBe(1);
    await act(async () => {
      pipelineOptions?.onSample?.(take(0.95));
      pipelineOptions?.onSample?.(take(1.05));
    });
    // The third sample finishes teaching and starts counting by the taught pattern.
    expect(pipelineModes).toEqual(["teach", "template"]);
    expect(pipelineOptions?.pattern?.templates).toHaveLength(3);
    expect(result.current.listening).toBe(true);
    expect(result.current.countingMode).toBe("template");
    expect(result.current.taught).toBe(true);
    const stored = tasbeehVoiceTemplatesStore.getState().patterns["zikr:after_prayer-tasbih"];
    expect(stored?.templates).toHaveLength(3);
    // Numbers only — never audio.
    expect(JSON.stringify(stored)).not.toMatch(/pcm|audio/i);
  });

  it("rejects a sample that sounds like a different zikr", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      pipelineOptions?.onSample?.(take(1));
      pipelineOptions?.onSample?.(withPauses([syntheticPhrase(new Array(60).fill("a"))]));
    });
    expect(result.current.teach.accepted).toBe(1);
    expect(result.current.teach.issue).toBe("too-long");
  });

  it("starts a taught zikr in template mode; skipping teaching counts pauses", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      expect(await result.current.start({ skipTeaching: true })).toBe("started");
    });
    expect(pipelineModes).toEqual(["pause"]);
    expect(result.current.countingMode).toBe("pause");
  });

  it('keeps a "Something else" pattern for the session only', async () => {
    mockUsesModel = false;
    const { result } = await setup(false, SOMETHING_ELSE);
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      pipelineOptions?.onSample?.(take(1));
    });
    await act(async () => {
      await result.current.finishTeaching();
    });
    expect(pipelineModes).toEqual(["teach", "template"]);
    expect(result.current.taught).toBe(true);
    expect(tasbeehVoiceTemplatesStore.getState().patterns).toEqual({});
  });

  it("cancels teaching when the app goes to the background", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      appState.emit("background");
    });
    expect(result.current.teach.status).toBe("idle");
    expect(mockPipeline.stop).toHaveBeenCalled();
  });

  it("hands the microphone back when Cancel is pressed on a re-teach", async () => {
    mockUsesModel = false;
    await teachThreeTakes();
    const { result } = await setup();
    await act(async () => {
      await result.current.start();
    });
    expect(pipelineModes).toEqual(["template"]);
    await act(async () => {
      await result.current.startTeaching();
    });
    expect(pipelineModes).toEqual(["template", "teach"]);
    await act(async () => {
      result.current.cancelTeaching({ resume: true });
    });
    expect(result.current.teach.status).toBe("idle");
    expect(pipelineModes).toEqual(["template", "teach", "template"]);
    expect(result.current.listening).toBe(true);
  });

  it("offers Re-teach after repeated manual corrections while counting by the pattern", async () => {
    mockUsesModel = false;
    await teachThreeTakes();
    const { result } = await setup();
    await act(async () => {
      await result.current.start();
    });
    for (let i = 0; i < RETEACH_NUDGE_AFTER - 1; i++) {
      await act(async () => result.current.noteCorrection());
    }
    expect(result.current.suggestReteach).toBe(false);
    await act(async () => result.current.noteCorrection());
    expect(result.current.suggestReteach).toBe(true);
    await act(async () => result.current.dismissReteach());
    expect(result.current.suggestReteach).toBe(false);
    await act(async () => result.current.noteCorrection());
    expect(result.current.suggestReteach).toBe(false);
  });

  it("persists templates learned from confident matches (features only)", async () => {
    mockUsesModel = false;
    await teachThreeTakes();
    const { result } = await setup();
    await act(async () => {
      await result.current.start();
    });
    const taught = pipelineOptions?.pattern;
    expect(taught).toBeTruthy();
    await act(async () => {
      pipelineOptions?.onPatternLearned?.({
        ...(taught as NonNullable<typeof taught>),
        learned: [(taught as NonNullable<typeof taught>).templates[0]],
      });
    });
    const stored = tasbeehVoiceTemplatesStore.getState().patterns["zikr:after_prayer-tasbih"];
    expect(stored?.templates).toHaveLength(3);
    expect(stored?.learned).toHaveLength(1);
  });
});

/** Teach SubhanAllah from three takes through the real hook, then release it. */
async function teachThreeTakes() {
  const { result, unmount } = await setup();
  await act(async () => {
    await result.current.startTeaching();
  });
  await act(async () => {
    pipelineOptions?.onSample?.(take(1));
    pipelineOptions?.onSample?.(take(0.95));
    pipelineOptions?.onSample?.(take(1.05));
  });
  await act(async () => {
    unmount();
  });
  pipelineModes.length = 0;
  pipelineOptions = null;
}

describe("re-teach while counting in a step flow (live race, D69)", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("keeps the teach panel open through the resume delay, then resumes once with the new pattern", async () => {
    mockUsesModel = false;
    await teachThreeTakes();
    const before = tasbeehVoiceTemplatesStore.getState().patterns["zikr:after_prayer-tasbih"]?.at;
    jest.useFakeTimers();
    const onVoiceCount = jest.fn();
    const view = await renderHook(() =>
      useVoiceTasbeehSteps({
        zikr: SUBHANALLAH,
        eligible: true,
        count: 0,
        target: 33,
        active: true,
        onVoiceCount,
      }),
    );
    await act(async () => view.result.current.toggle());
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(view.result.current.voice.listening).toBe(true);
    expect(pipelineModes).toEqual(["template"]);

    // Re-teach while counting: the panel switches at once and nothing resumes counting.
    await act(async () => view.result.current.teach());
    expect(view.result.current.voice.teach.status).toBe("recording");
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        jest.advanceTimersByTime(400);
      });
    }
    expect(view.result.current.voice.teach.status).toBe("recording");
    expect(view.result.current.on).toBe(true);
    expect(pipelineModes).toEqual(["template", "teach"]);
    // A stray resume cannot take the microphone from teaching.
    let late = "";
    await act(async () => {
      late = await view.result.current.voice.start();
    });
    expect(late).toBe("busy");
    expect(pipelineModes).toEqual(["template", "teach"]);

    // Three samples: the new pattern is saved and counting resumes exactly once.
    await act(async () => {
      pipelineOptions?.onSample?.(take(1.02));
      pipelineOptions?.onSample?.(take(0.97));
      pipelineOptions?.onSample?.(take(1.04));
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        jest.advanceTimersByTime(400);
      });
    }
    expect(view.result.current.voice.teach.status).toBe("idle");
    expect(view.result.current.voice.listening).toBe(true);
    expect(pipelineModes).toEqual(["template", "teach", "template"]);
    expect(pipelineOptions?.pattern?.templates).toHaveLength(3);
    const after = tasbeehVoiceTemplatesStore.getState().patterns["zikr:after_prayer-tasbih"]?.at;
    expect(after).not.toBe(before);
    await act(async () => {
      view.unmount();
    });
  });
});

describe("NO_VOICE", () => {
  it("is an inert stand-in that never starts anything", async () => {
    await expect(NO_VOICE.requestPermission()).resolves.toBe("denied");
    await expect(NO_VOICE.start()).resolves.toBe("unavailable");
    await expect(NO_VOICE.startTeaching()).resolves.toBe("unavailable");
    await expect(NO_VOICE.finishTeaching()).resolves.toBe("unavailable");
  });
});

describe("useVoiceTasbeeh — edge cases", () => {
  const pipelineMock = jest.requireMock("@/lib/tasbeeh-voice/pipeline") as {
    startVoicePipeline: jest.Mock;
  };
  const { deferred } = require("@/test-support/async") as typeof import("@/test-support/async");
  const { AudioContext, SSR_AUDIO_CONTEXT } =
    require("@/providers/audio-player-context") as typeof import("@/providers/audio-player-context");
  const React = require("react") as typeof import("react");

  /** Captures the pipeline's options but resolves it only when `release()` runs. */
  function holdNextPipeline() {
    const gate = deferred<typeof mockPipeline>();
    pipelineMock.startVoicePipeline.mockImplementationOnce((options: VoicePipelineOptions) => {
      pipelineOptions = options;
      pipelineModes.push(options.mode);
      return gate.promise;
    });
    return { release: () => gate.resolve(mockPipeline) };
  }

  async function startCounting(result: { current: ReturnType<typeof useVoiceTasbeeh> }) {
    let outcome = "";
    await act(async () => {
      outcome = await result.current.start();
    });
    return outcome;
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it("is unavailable without a zikr", async () => {
    const view = await renderHook(() =>
      useVoiceTasbeeh({ zikr: null, atLimit: false, onVoiceCount: jest.fn() }),
    );
    expect(view.result.current.available).toBe(false);
    expect(view.result.current.taught).toBe(false);
    let counting = "";
    let teaching = "";
    await act(async () => {
      counting = await view.result.current.start();
      teaching = await view.result.current.startTeaching();
    });
    expect(counting).toBe("unavailable");
    expect(teaching).toBe("unavailable");
    expect(pipelineOptions).toBeNull();
  });

  it("does not ask for the microphone where the platform cannot listen", async () => {
    mockPlatformAvailable = false;
    const { result } = await setup();
    expect(result.current.platformAvailable).toBe(false);
    expect(result.current.permission).toBeNull();
    expect(mockCapture.getPermission).not.toHaveBeenCalled();
  });

  it.each([
    ["the installed engine", "tilawa-fastconformer"],
    ["FastConformer when none is recorded", null],
  ])("loads the listener store with %s", async (_label, engine) => {
    const load = jest.fn(async () => undefined);
    quranListenerStore.setState({
      isReady: false,
      load,
      listener: { ...quranListenerStore.getState().listener, engine: engine as never },
    });
    await setup();
    expect(load).toHaveBeenCalledWith("tilawa-fastconformer");
  });

  it("requests the microphone only when it is not granted yet", async () => {
    const { result } = await setup();
    let granted = "";
    await act(async () => {
      granted = await result.current.requestPermission();
    });
    expect(granted).toBe("granted");
    expect(mockCapture.requestPermission).not.toHaveBeenCalled();

    mockCapture.getPermission.mockResolvedValueOnce("undetermined");
    mockCapture.requestPermission.mockResolvedValueOnce("denied");
    let next = "";
    await act(async () => {
      next = await result.current.requestPermission();
    });
    expect(next).toBe("denied");
    expect(result.current.permission).toBe("denied");
  });

  it("reports a refused microphone as denied", async () => {
    const { result } = await setup();
    mockCapture.getPermission.mockResolvedValueOnce("denied");
    expect(await startCounting(result)).toBe("denied");
    expect(pipelineOptions).toBeNull();
  });

  it("treats a second start while starting or listening as already started", async () => {
    const { result } = await setup();
    let first: Promise<string> = Promise.resolve("");
    let second = "";
    await act(async () => {
      first = result.current.start();
      second = await result.current.start();
      await first;
    });
    expect(second).toBe("started");
    await expect(first).resolves.toBe("started");
    expect(await startCounting(result)).toBe("started");
    expect(pipelineModes).toEqual(["spotter"]);
  });

  it("stops with the user reason by default and does not report it as an auto-stop", async () => {
    const { result, onAutoStop } = await setup();
    await startCounting(result);
    await act(async () => result.current.stop());
    expect(result.current.session.stopReason).toBe("user");
    expect(onAutoStop).not.toHaveBeenCalled();
  });

  it("pauses the app's audio player while it listens or teaches", async () => {
    const audio = { ...SSR_AUDIO_CONTEXT, isPlaying: true, toggle: jest.fn() };
    const view = await renderHook(
      () => useVoiceTasbeeh({ zikr: SUBHANALLAH, atLimit: false, onVoiceCount: jest.fn() }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) =>
          React.createElement(AudioContext.Provider, { value: audio }, children),
      },
    );
    await startCounting(view.result);
    expect(audio.toggle).toHaveBeenCalledTimes(1);
    await act(async () => view.result.current.stop());
    await act(async () => {
      await view.result.current.startTeaching();
    });
    expect(audio.toggle).toHaveBeenCalledTimes(2);
  });

  it("forwards speech, level, failures and the spotter threshold from the counting pipeline", async () => {
    const { result, onAutoStop } = await setup();
    await startCounting(result);
    // The spotter phrase has a calibrated (log-score) threshold; phrase-less counting uses 0.
    expect(pipelineOptions?.threshold?.()).not.toBe(0);
    await act(async () => {
      pipelineOptions?.onSpeech?.(true);
      pipelineOptions?.onLevel?.(-10);
    });
    expect(result.current.speaking).toBe(true);
    expect(result.current.level).toBe(1);
    await act(async () => {
      pipelineOptions?.onSpeech?.(false);
      pipelineOptions?.onLevel?.(-100);
    });
    expect(result.current.speaking).toBe(false);
    expect(result.current.level).toBe(0);
    await act(async () => {
      pipelineOptions?.onFailure?.("capture-failed");
    });
    expect(result.current.session.stopReason).toBe("error");
    expect(onAutoStop).toHaveBeenCalledWith("error", "capture-failed");
  });

  it("uses no spotter threshold for a zikr without a catalog phrase", async () => {
    mockUsesModel = false;
    const { result } = await setup(false, SOMETHING_ELSE);
    await act(async () => {
      await result.current.start({ skipTeaching: true });
    });
    expect(pipelineOptions?.threshold?.()).toBe(0);
  });

  it("gives up when listening is stopped while the microphone is starting", async () => {
    const held = holdNextPipeline();
    const { result } = await setup();
    let outcome: Promise<string> = Promise.resolve("");
    await act(async () => {
      outcome = result.current.start();
    });
    await act(async () => result.current.stop());
    held.release();
    await act(async () => {
      await outcome;
    });
    await expect(outcome).resolves.toBe("error");
    expect(result.current.listening).toBe(false);
    expect(mockPipeline.stop).toHaveBeenCalled();
  });

  it.each([
    ["a refused microphone", new Error("Permission denied"), "denied", "mic-denied"],
    ["an engine failure", new Error("init crashed"), "error", "engine-init-failed"],
  ])(
    "stops with an error when the pipeline fails to start (%s)",
    async (_l, error, outcome, code) => {
      pipelineMock.startVoicePipeline.mockImplementationOnce(() => Promise.reject(error));
      const { result, onAutoStop } = await setup();
      expect(await startCounting(result)).toBe(outcome);
      expect(result.current.session.stopReason).toBe("error");
      expect(onAutoStop).toHaveBeenCalledWith("error", code);
    },
  );

  it("returns busy when teaching starts while the start waits for the microphone permission", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    const permission = deferred<string>();
    mockCapture.getPermission.mockImplementationOnce(() => permission.promise as never);
    let outcome: Promise<string> = Promise.resolve("");
    await act(async () => {
      outcome = result.current.start();
    });
    await act(async () => {
      await result.current.startTeaching();
    });
    permission.resolve("granted");
    await act(async () => {
      await outcome;
    });
    await expect(outcome).resolves.toBe("busy");
    expect(pipelineModes).toEqual(["teach"]);
    expect(result.current.teach.status).toBe("recording");
  });

  it("ignores learned templates while teaching, and keeps a session pattern up to date", async () => {
    mockUsesModel = false;
    const { result } = await setup(false, SOMETHING_ELSE);
    // Count by pauses first: a "Something else" without a pattern learns nothing.
    await act(async () => {
      await result.current.start({ skipTeaching: true });
    });
    const countingOptions = pipelineOptions;
    const stray = { templates: [], learned: [], threshold: 1, at: 1 } as never;
    await act(async () => {
      countingOptions?.onPatternLearned?.(stray);
    });
    expect(result.current.taught).toBe(false);

    // While teaching, a late learned template from counting is ignored.
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      countingOptions?.onPatternLearned?.(stray);
    });
    expect(result.current.taught).toBe(false);
    await act(async () => {
      pipelineOptions?.onSample?.(take(1));
    });
    await act(async () => {
      await result.current.finishTeaching();
    });
    expect(result.current.taught).toBe(true);

    // Counting by the session pattern keeps what it learns for the next start.
    const pattern = pipelineOptions?.pattern as NonNullable<VoicePipelineOptions["pattern"]>;
    const learned = { ...pattern, learned: [pattern.templates[0]] };
    await act(async () => {
      pipelineOptions?.onPatternLearned?.(learned);
    });
    await act(async () => result.current.stop());
    await startCounting(result);
    expect(pipelineOptions?.pattern).toEqual(learned);
    expect(tasbeehVoiceTemplatesStore.getState().patterns).toEqual({});
  });

  it("resumes pause counting when a re-teach is cancelled", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.start({ skipTeaching: true });
    });
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      result.current.cancelTeaching({ resume: true });
    });
    expect(pipelineModes).toEqual(["pause", "teach", "pause"]);
    expect(result.current.countingMode).toBe("pause");
  });

  it("fails to finish teaching without any accepted sample", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.startTeaching();
    });
    let outcome = "";
    await act(async () => {
      outcome = await result.current.finishTeaching();
    });
    expect(outcome).toBe("error");
    expect(result.current.teach.status).toBe("idle");
  });

  it("does not restart teaching that is already recording", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.startTeaching();
    });
    let again = "";
    await act(async () => {
      again = await result.current.startTeaching();
    });
    expect(again).toBe("started");
    expect(pipelineModes).toEqual(["teach"]);
  });

  it("ends teaching when the microphone is not allowed", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    mockCapture.getPermission.mockResolvedValueOnce("undetermined");
    let outcome = "";
    await act(async () => {
      outcome = await result.current.startTeaching();
    });
    expect(outcome).toBe("needs-permission");
    expect(result.current.teach.status).toBe("idle");
    expect(pipelineOptions).toBeNull();
  });

  it("fails teaching cancelled while the permission check is pending", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    const permission = deferred<string>();
    mockCapture.getPermission.mockImplementationOnce(() => permission.promise as never);
    let outcome: Promise<string> = Promise.resolve("");
    await act(async () => {
      outcome = result.current.startTeaching();
    });
    await act(async () => result.current.cancelTeaching());
    permission.resolve("granted");
    await act(async () => {
      await outcome;
    });
    await expect(outcome).resolves.toBe("error");
    expect(pipelineOptions).toBeNull();
  });

  it("fails teaching cancelled while the counting microphone is closing", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.start({ skipTeaching: true });
    });
    const closing = deferred<void>();
    mockPipeline.stop.mockImplementationOnce(() => closing.promise);
    let outcome: Promise<string> = Promise.resolve("");
    await act(async () => {
      outcome = result.current.startTeaching();
    });
    await act(async () => result.current.cancelTeaching());
    closing.resolve();
    await act(async () => {
      await outcome;
    });
    await expect(outcome).resolves.toBe("error");
    expect(pipelineModes).toEqual(["pause"]);
  });

  it("releases a teaching microphone that opened after teaching was cancelled", async () => {
    mockUsesModel = false;
    const held = holdNextPipeline();
    const { result } = await setup();
    let outcome: Promise<string> = Promise.resolve("");
    await act(async () => {
      outcome = result.current.startTeaching();
    });
    await act(async () => result.current.cancelTeaching());
    held.release();
    await act(async () => {
      await outcome;
    });
    await expect(outcome).resolves.toBe("error");
    expect(mockPipeline.stop).toHaveBeenCalled();
  });

  it.each([
    ["a refused microphone", new Error("NotAllowedError"), "denied"],
    ["a capture failure", new Error("capture crashed"), "error"],
  ])("cancels teaching when its microphone fails to open (%s)", async (_l, error, outcome) => {
    mockUsesModel = false;
    pipelineMock.startVoicePipeline.mockImplementationOnce(() => Promise.reject(error));
    const { result } = await setup();
    let got = "";
    await act(async () => {
      got = await result.current.startTeaching();
    });
    expect(got).toBe(outcome);
    expect(result.current.teach.status).toBe("idle");
  });

  it("handles teaching pipeline events", async () => {
    mockUsesModel = false;
    const { result } = await setup();
    await act(async () => {
      await result.current.startTeaching();
    });
    await act(async () => {
      pipelineOptions?.onTooLong?.();
      pipelineOptions?.onLevel?.(-35);
    });
    expect(result.current.teach.issue).toBe("too-long");
    expect(result.current.level).toBeCloseTo(0.5);
    await act(async () => {
      pipelineOptions?.onFailure?.("capture-failed");
    });
    expect(result.current.teach.status).toBe("idle");

    await act(async () => {
      await result.current.startTeaching();
    });
    expect(result.current.teach.status).toBe("recording");
    const teachOptions = pipelineOptions;
    await act(async () => {
      teachOptions?.onInterrupted?.();
    });
    expect(result.current.teach.status).toBe("idle");
    // A late sample after teaching ended is ignored.
    await act(async () => {
      teachOptions?.onSample?.(take(1));
    });
    expect(result.current.teach.accepted).toBe(0);
  });

  it("ignores corrections when not listening", async () => {
    mockUsesModel = false;
    await teachThreeTakes();
    const { result } = await setup();
    for (let i = 0; i < RETEACH_NUDGE_AFTER; i++) {
      await act(async () => result.current.noteCorrection());
    }
    await startCounting(result);
    await act(async () => result.current.noteCorrection());
    expect(result.current.suggestReteach).toBe(false);
  });

  it("drops teaching in progress when the zikr changes", async () => {
    mockUsesModel = false;
    const view = await renderHook(
      ({ zikr }: { zikr: VoiceZikr }) =>
        useVoiceTasbeeh({ zikr, atLimit: false, onVoiceCount: jest.fn() }),
      { initialProps: { zikr: SUBHANALLAH } },
    );
    await act(async () => {
      await view.result.current.startTeaching();
    });
    expect(view.result.current.teach.status).toBe("recording");
    await view.rerender({
      zikr: { ...SUBHANALLAH, key: "zikr:after_prayer-tahmid", label: "Alhamdulillah" },
    });
    expect(view.result.current.teach.status).toBe("idle");
  });

  it("switches off after the configured silence", async () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 30, 12, 0) });
    const { result, onAutoStop } = await setup();
    await startCounting(result);
    expect(result.current.listening).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current.listening).toBe(true);
    await act(async () => {
      jest.advanceTimersByTime(31_000);
    });
    expect(result.current.listening).toBe(false);
    expect(onAutoStop).toHaveBeenCalledWith("silence", null);
  });

  it("keeps listening when the app returns to the foreground", async () => {
    const { result } = await setup();
    await startCounting(result);
    await act(async () => {
      appState.emit("active");
    });
    expect(result.current.listening).toBe(true);
  });
});
