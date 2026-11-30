import type {
  CaptureChunkListener,
  CaptureStatusListener,
  RecitationCapture,
} from "@/lib/quran-companion/audio/types";
import { PracticeError } from "@/lib/quran-companion/error-codes";
import type { LoadedModelAssets } from "@/lib/quran-companion/model/types";
import { claimMicrophone, microphoneOwner, releaseMicrophone } from "@/lib/speech/mic-owner";
import { deferred } from "@/test-support/async";

import {
  LIVE_TRIGGER_MS,
  modelFromAssets,
  openPronunciationRecorder,
  SILENCE_RMS,
  type TakeRun,
  voicedFrames,
} from "./pipeline";
import { MAX_TAKE_MS } from "./session";

const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 1280; // 80 ms
const LIVE_SAMPLES = (LIVE_TRIGGER_MS / 1000) * SAMPLE_RATE;
const MAX_SAMPLES = (MAX_TAKE_MS / 1000) * SAMPLE_RATE;

const MATRIX = { logprobs: new Float32Array(0), timeSteps: 0, vocabSize: 1 };
type RunImpl = (audio: Float32Array) => Promise<typeof MATRIX>;
const mockRun = jest.fn<ReturnType<RunImpl>, Parameters<RunImpl>>(async () => MATRIX);
const mockRunner = {
  run: (audio: Float32Array) => mockRun(audio),
  release: jest.fn(async () => {}),
};

let mockIsFastConformer = true;
jest.mock("@/lib/quran-companion/audio/audio-mode", () => ({
  enterRecordMode: jest.fn(async () => {}),
  restorePlaybackMode: jest.fn(async () => {}),
}));
jest.mock("@/lib/speech/fastconformer", () => ({
  isFastConformerManifest: () => mockIsFastConformer,
  openFastConformerRunner: jest.fn(async () => mockRunner),
}));
jest.mock("@/stores/quran-listener-store", () => ({
  loadInstalledModel: jest.fn(async () => ({
    manifest: { version: "test" },
    assets: {
      json: {
        "vocab.json": { "0": "<unk>", "1": "▁ب", "2": "سم" },
        "export_metadata.json": { blank_id: 3 },
        "quran.json": [{ surah: 1, ayah: 1, text_clean: "بسم" }],
      },
    },
  })),
}));

function fakeCapture(startImpl?: () => Promise<void>) {
  let onChunk: CaptureChunkListener = () => {};
  let onStatus: CaptureStatusListener | undefined;
  const capture = {
    available: true,
    getPermission: async () => "granted" as const,
    requestPermission: async () => "granted" as const,
    start: jest.fn(async (listener: CaptureChunkListener, status?: CaptureStatusListener) => {
      onChunk = listener;
      onStatus = status;
      await startImpl?.();
    }),
    stop: jest.fn(async () => {}),
  } satisfies RecitationCapture;
  return {
    capture,
    feed: (samples: number, value = 0.1) => onChunk(new Float32Array(samples).fill(value)),
    status: (event: Parameters<CaptureStatusListener>[0]) => onStatus?.(event),
  };
}

async function errorOf(promise: Promise<unknown>): Promise<PracticeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PracticeError) return error;
    throw error;
  }
  throw new Error("expected a PracticeError");
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRun.mockImplementation(async () => MATRIX);
  mockIsFastConformer = true;
});

describe("voicedFrames", () => {
  it("flags each 80 ms frame against the silence floor, including a short last frame", () => {
    const take = new Float32Array(FRAME_SAMPLES * 2 + 100);
    take.fill(SILENCE_RMS * 2, FRAME_SAMPLES, FRAME_SAMPLES * 2);
    take.fill(SILENCE_RMS * 2, FRAME_SAMPLES * 2);
    expect([...voicedFrames(take)]).toEqual([0, 1, 1]);
  });

  it("has no frames for an empty take", () => {
    expect(voicedFrames(new Float32Array(0))).toHaveLength(0);
  });
});

describe("modelFromAssets", () => {
  const assets = (json: Record<string, unknown>): LoadedModelAssets => ({ json });
  const vocab = { "0": "<unk>", "1": "▁ب", "2": "سم", "1024": "x" };
  const quran = [{ surah: 1, ayah: 1, text_clean: "بسم" }];

  it("builds the piece index with the exported blank id and indexes the corpus", () => {
    const model = modelFromAssets(
      assets({ "vocab.json": vocab, "export_metadata.json": { blank_id: 2 }, "quran.json": quran }),
      "v1",
    );
    expect(model.version).toBe("v1");
    expect(model.pieces.blankId).toBe(2);
    expect(model.corpus.get("1:1")).toBe("بسم");
  });

  it("defaults the blank id to 1024 without export metadata", () => {
    const model = modelFromAssets(assets({ "vocab.json": vocab, "quran.json": quran }), "v1");
    expect(model.pieces.blankId).toBe(1024);
  });

  it.each([
    ["no vocab", { "quran.json": quran }],
    ["no corpus array", { "vocab.json": vocab, "quran.json": { rows: [] } }],
  ])("reports model-missing with %s", (_label, json) => {
    expect(() => modelFromAssets(assets(json), "v1")).toThrow(
      expect.objectContaining({ code: "model-missing" }),
    );
  });
});

describe("openPronunciationRecorder", () => {
  it("refuses a model that is not the pinned FastConformer build", async () => {
    mockIsFastConformer = false;
    await expect(errorOf(openPronunciationRecorder())).resolves.toMatchObject({
      code: "model-missing",
    });
  });

  it("refuses to start or run once disposed", async () => {
    const recorder = await openPronunciationRecorder();
    await recorder.dispose();
    await recorder.dispose();
    expect(mockRunner.release).toHaveBeenCalledTimes(1);
    const { capture } = fakeCapture();
    await expect(errorOf(recorder.startTake(capture))).resolves.toMatchObject({
      code: "engine-init-failed",
    });
    expect(capture.start).not.toHaveBeenCalled();
    await expect(errorOf(recorder.finishTake(0))).resolves.toMatchObject({
      code: "engine-init-failed",
    });
  });

  it("reports the input level per chunk, clamped to 0…1", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, feed } = fakeCapture();
    const onLevel = jest.fn();
    await recorder.startTake(capture, { onLevel });
    feed(100, 0);
    feed(100, 1);
    feed(100, 0.01);
    expect(onLevel.mock.calls.map(([level]) => level)).toEqual([0, 1, expect.any(Number)]);
    const mid = onLevel.mock.calls[2][0] as number;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    await recorder.dispose();
  });

  it("ignores audio after the take stopped", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, feed } = fakeCapture();
    const onLevel = jest.fn();
    await recorder.startTake(capture, { onLevel });
    await recorder.cancelTake();
    feed(100);
    expect(onLevel).not.toHaveBeenCalled();
    await recorder.dispose();
  });

  it("caps the take at the maximum length and tells the screen once", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, feed } = fakeCapture();
    const onCap = jest.fn();
    const onLevel = jest.fn();
    await recorder.startTake(capture, { onCap, onLevel });
    feed(MAX_SAMPLES - 100);
    expect(onCap).not.toHaveBeenCalled();
    feed(1000);
    expect(onCap).toHaveBeenCalledTimes(1);
    feed(1000);
    expect(onLevel).toHaveBeenCalledTimes(2);
    const run = await recorder.finishTake(0);
    expect(run?.durationMs).toBe(MAX_TAKE_MS);
    expect(mockRun.mock.calls[0][0]).toHaveLength(MAX_SAMPLES);
    await recorder.dispose();
  });

  it("forwards capture interruptions only", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, status } = fakeCapture();
    const onInterrupted = jest.fn();
    await recorder.startTake(capture, { onInterrupted });
    status({ sampleRate: 48_000 });
    expect(onInterrupted).not.toHaveBeenCalled();
    status({ interrupted: true });
    expect(onInterrupted).toHaveBeenCalledTimes(1);
    await recorder.dispose();
  });

  it("ignores a preemption that arrives before the take started recording", async () => {
    const recorder = await openPronunciationRecorder();
    const previousRelease = deferred<void>();
    const previousOwner = jest.fn(() => previousRelease.promise);
    await claimMicrophone("quran-practice", previousOwner);

    const { capture } = fakeCapture();
    const onInterrupted = jest.fn();
    // startTake is still waiting for the previous owner to let go …
    const starting = recorder.startTake(capture, { onInterrupted });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(previousOwner).toHaveBeenCalledTimes(1);
    // … when dictation takes the mic from it.
    const dictation = jest.fn();
    await claimMicrophone("dictation", dictation);
    expect(onInterrupted).not.toHaveBeenCalled();
    expect(capture.stop).not.toHaveBeenCalled();
    expect(microphoneOwner()).toBe("dictation");

    previousRelease.resolve();
    await starting;
    releaseMicrophone(dictation);
    await recorder.dispose();
  });

  it("drops the take and maps a capture start failure to a practice error", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture } = fakeCapture(async () => {
      throw new Error("Permission denied");
    });
    await expect(errorOf(recorder.startTake(capture))).resolves.toMatchObject({
      code: "mic-denied",
    });
    expect(microphoneOwner()).toBeNull();
    const plain = fakeCapture(async () => {
      throw new Error("start failed");
    });
    await expect(errorOf(recorder.startTake(plain.capture))).resolves.toMatchObject({
      code: "capture-failed",
    });
    await recorder.dispose();
  });

  it("rethrows a practice error from capture start unchanged", async () => {
    const recorder = await openPronunciationRecorder();
    const failure = new PracticeError("mic-unavailable");
    const { capture } = fakeCapture(async () => {
      throw failure;
    });
    await expect(errorOf(recorder.startTake(capture))).resolves.toBe(failure);
    await recorder.dispose();
  });

  it("returns null for a take shorter than the minimum", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, feed } = fakeCapture();
    await recorder.startTake(capture);
    feed(1600);
    await expect(recorder.finishTake(500)).resolves.toBeNull();
    expect(mockRun).not.toHaveBeenCalled();
    await recorder.dispose();
  });

  it("maps a failing final run to a practice error", async () => {
    const recorder = await openPronunciationRecorder();
    const { capture, feed } = fakeCapture();
    await recorder.startTake(capture);
    feed(SAMPLE_RATE);
    mockRun.mockRejectedValueOnce(new Error("session crashed"));
    await expect(errorOf(recorder.finishTake(0))).resolves.toMatchObject({
      code: "engine-runtime",
    });
    await recorder.dispose();
  });

  describe("live runs", () => {
    it("runs over the take so far every 500 ms of new audio, one run at a time", async () => {
      const recorder = await openPronunciationRecorder();
      const { capture, feed } = fakeCapture();
      const gate = deferred<typeof MATRIX>();
      mockRun.mockImplementationOnce(() => gate.promise);
      const onLive = jest.fn<void, [TakeRun]>();
      await recorder.startTake(capture, { onLive });

      feed(LIVE_SAMPLES / 2);
      expect(mockRun).not.toHaveBeenCalled();
      feed(LIVE_SAMPLES / 2);
      expect(mockRun).toHaveBeenCalledTimes(1);
      // The two chunks were joined into one buffer for the run.
      expect(mockRun.mock.calls[0][0]).toHaveLength(LIVE_SAMPLES);

      // Another 500 ms while the first run is in flight: no queued run.
      feed(LIVE_SAMPLES);
      expect(mockRun).toHaveBeenCalledTimes(1);

      gate.resolve(MATRIX);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(onLive).toHaveBeenCalledTimes(1);
      expect(onLive.mock.calls[0][0].durationMs).toBe(LIVE_TRIGGER_MS);

      // The final run covers the whole take (more audio than the live run saw).
      const run = await recorder.finishTake(0);
      expect(mockRun).toHaveBeenCalledTimes(2);
      expect(run?.durationMs).toBe(LIVE_TRIGGER_MS * 2);
      await recorder.dispose();
    });

    it("reuses a live run that already covered the whole take", async () => {
      const recorder = await openPronunciationRecorder();
      const { capture, feed } = fakeCapture();
      const gate = deferred<typeof MATRIX>();
      mockRun.mockImplementationOnce(() => gate.promise);
      const onLive = jest.fn();
      await recorder.startTake(capture, { onLive });
      feed(LIVE_SAMPLES);

      const finishing = recorder.finishTake(0);
      gate.resolve(MATRIX);
      const run = await finishing;
      expect(run).toMatchObject({ matrix: MATRIX, durationMs: LIVE_TRIGGER_MS });
      expect(mockRun).toHaveBeenCalledTimes(1);
      // The take had already stopped when the live run landed: no live report.
      expect(onLive).not.toHaveBeenCalled();
      await recorder.dispose();
    });

    it("drops a live run that lands after the take was cancelled", async () => {
      const recorder = await openPronunciationRecorder();
      const { capture, feed } = fakeCapture();
      const gate = deferred<typeof MATRIX>();
      mockRun.mockImplementationOnce(() => gate.promise);
      const onLive = jest.fn();
      await recorder.startTake(capture, { onLive });
      feed(LIVE_SAMPLES);

      const finishing = recorder.finishTake(0);
      // Let finishTake stop capture and start waiting on the live run.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await recorder.cancelTake();
      gate.resolve(MATRIX);
      await expect(finishing).resolves.toBeNull();
      expect(onLive).not.toHaveBeenCalled();
      expect(mockRun).toHaveBeenCalledTimes(1);
      await recorder.dispose();
    });

    it("ignores a failed live run and runs again at the end", async () => {
      const recorder = await openPronunciationRecorder();
      const { capture, feed } = fakeCapture();
      mockRun.mockRejectedValueOnce(new Error("live failed"));
      const onLive = jest.fn();
      await recorder.startTake(capture, { onLive });
      feed(LIVE_SAMPLES);
      const run = await recorder.finishTake(0);
      expect(run).toMatchObject({ matrix: MATRIX, durationMs: LIVE_TRIGGER_MS });
      expect(mockRun).toHaveBeenCalledTimes(2);
      expect(onLive).not.toHaveBeenCalled();
      await recorder.dispose();
    });
  });
});
