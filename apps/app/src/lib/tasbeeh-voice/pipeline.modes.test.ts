import type { RecitationCapture } from "@/lib/quran-companion/audio/types";
import { PracticeError } from "@/lib/quran-companion/error-codes";
import { openFastConformerRunner } from "@/lib/speech/fastconformer";
import { claimMicrophone, microphoneOwner, releaseMicrophone } from "@/lib/speech/mic-owner";
import { loadInstalledModel } from "@/stores/quran-listener-store";
import { deferred } from "@/test-support/async";
import { fakeRunner } from "@/test-support/tasbeeh-voice";

import { createVoiceListener, type VoiceListenerOptions } from "./listener";
import type { TaughtPattern } from "./matcher";
import { createPauseCounter } from "./pause-count";
import { VOICE_PHRASES } from "./phrases";
import { startVoicePipeline, type VoicePipelineOptions } from "./pipeline";
import { createTeachRecorder, createTemplateCounter } from "./template-count";

jest.mock("@/lib/quran-companion/audio/audio-mode", () => ({
  enterRecordMode: jest.fn(async () => {}),
  restorePlaybackMode: jest.fn(async () => {}),
}));
jest.mock("@/lib/speech/fastconformer", () => ({
  openFastConformerRunner: jest.fn(),
}));
jest.mock("@/stores/quran-listener-store", () => ({
  loadInstalledModel: jest.fn(),
}));

function fakeListener() {
  return {
    feed: jest.fn(),
    mute: jest.fn(),
    finish: jest.fn(async () => {}),
    dispose: jest.fn(),
    audioMs: 0,
  };
}

let lastListener: ReturnType<typeof fakeListener>;
const nextListener = () => {
  lastListener = fakeListener();
  return lastListener;
};

jest.mock("./template-count", () => ({
  createTeachRecorder: jest.fn(() => nextListener()),
  createTemplateCounter: jest.fn(() => nextListener()),
}));
jest.mock("./pause-count", () => ({
  createPauseCounter: jest.fn(() => nextListener()),
}));
jest.mock("./listener", () => ({
  createVoiceListener: jest.fn(() => nextListener()),
}));

type StatusCb = (status: { interrupted?: boolean }) => void;
type FakeCapture = RecitationCapture & { start: jest.Mock; stop: jest.Mock };

function fakeCapture(): FakeCapture {
  return {
    available: true,
    getPermission: async () => "granted",
    requestPermission: async () => "granted",
    start: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
  };
}

function setup(overrides: Partial<VoicePipelineOptions> = {}) {
  const capture = fakeCapture();
  const options: VoicePipelineOptions = {
    capture,
    mode: "pause",
    onHit: jest.fn(),
    onFailure: jest.fn(),
    onInterrupted: jest.fn(),
    ...overrides,
  };
  const started = () => {
    const [feed, onStatus] = capture.start.mock.calls[0] as [(pcm: Float32Array) => void, StatusCb];
    return { feed, onStatus };
  };
  return { capture, options, started };
}

const PATTERN = { id: "taught" } as unknown as TaughtPattern;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadInstalledModel).mockResolvedValue({ assets: { dir: "model" } } as never);
  jest.mocked(openFastConformerRunner).mockImplementation(async () => fakeRunner());
});

describe("startVoicePipeline — model-free modes", () => {
  it("teach mode records bursts and hands each one to onSample", async () => {
    const onSample = jest.fn();
    const onTooLong = jest.fn();
    const { options, started } = setup({ mode: "teach", onSample, onTooLong });
    const pipeline = await startVoicePipeline(options);

    const recorder = jest.mocked(createTeachRecorder).mock.calls[0][0];
    expect(recorder.onTooLong).toBe(onTooLong);
    const pcm = new Float32Array(4);
    recorder.onSample(pcm);
    expect(onSample).toHaveBeenCalledWith(pcm);

    started().feed(pcm);
    expect(lastListener.feed).toHaveBeenCalledWith(pcm);
    pipeline.mute(500);
    expect(lastListener.mute).toHaveBeenCalledWith(500);
    await pipeline.stop();
  });

  it("teach mode tolerates a missing onSample handler", async () => {
    const { options } = setup({ mode: "teach" });
    const pipeline = await startVoicePipeline(options);
    const recorder = jest.mocked(createTeachRecorder).mock.calls[0][0];
    expect(() => recorder.onSample(new Float32Array(2))).not.toThrow();
    await pipeline.stop();
  });

  it("template mode with a taught pattern uses the template counter", async () => {
    const onPatternLearned = jest.fn();
    const { options } = setup({ mode: "template", pattern: PATTERN, onPatternLearned });
    const pipeline = await startVoicePipeline(options);
    expect(createTemplateCounter).toHaveBeenCalledWith(
      expect.objectContaining({ pattern: PATTERN, onHit: options.onHit, onPatternLearned }),
    );
    expect(createPauseCounter).not.toHaveBeenCalled();
    await pipeline.stop();
  });

  it("template mode without a pattern falls back to the pause counter", async () => {
    const { options } = setup({ mode: "template", pattern: null });
    const pipeline = await startVoicePipeline(options);
    expect(createTemplateCounter).not.toHaveBeenCalled();
    expect(createPauseCounter).toHaveBeenCalledTimes(1);
    await pipeline.stop();
  });

  it("reports an interruption only when the capture status says so", async () => {
    const { options, started } = setup();
    const pipeline = await startVoicePipeline(options);
    const { onStatus } = started();
    onStatus({ interrupted: false });
    expect(options.onInterrupted).not.toHaveBeenCalled();
    onStatus({ interrupted: true });
    expect(options.onInterrupted).toHaveBeenCalledTimes(1);
    await pipeline.stop();
  });

  it("finishes stopping even when a stop step throws", async () => {
    const { capture, options } = setup();
    capture.stop.mockRejectedValueOnce(new Error("already gone"));
    const pipeline = await startVoicePipeline(options);
    await expect(pipeline.stop()).resolves.toBeUndefined();
    expect(lastListener.dispose).toHaveBeenCalledTimes(1);
    expect(microphoneOwner()).toBeNull();
  });

  it("ignores a mic claim that lands while it is already stopping", async () => {
    const { capture, options } = setup();
    const pipeline = await startVoicePipeline(options);
    const other = () => {};
    // Another feature grabs the mic re-entrantly, mid-stop (before the release).
    lastListener.dispose.mockImplementationOnce(() => {
      void claimMicrophone("dictation", other);
    });
    await pipeline.stop();
    expect(options.onInterrupted).not.toHaveBeenCalled();
    expect(capture.stop).toHaveBeenCalledTimes(1);
    expect(microphoneOwner()).toBe("dictation");
    releaseMicrophone(other);
  });

  it("wraps a non-Error capture failure into capture-failed", async () => {
    const { capture, options } = setup();
    capture.start.mockRejectedValueOnce(null);
    await expect(startVoicePipeline(options)).rejects.toMatchObject({
      code: "capture-failed",
      message: "capture-failed",
    });
  });

  it("classifies a thrown capture error by its message", async () => {
    const { capture, options } = setup();
    capture.start.mockRejectedValueOnce(new Error("Permission denied"));
    await expect(startVoicePipeline(options)).rejects.toMatchObject({
      code: "mic-denied",
      message: "Permission denied",
    });
  });
});

describe("startVoicePipeline — spotter mode", () => {
  it("refuses to start without a phrase and frees the mic", async () => {
    const { options } = setup({ mode: "spotter", phrase: null });
    const error = await startVoicePipeline(options).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PracticeError);
    expect((error as PracticeError).code).toBe("engine-init-failed");
    expect(openFastConformerRunner).not.toHaveBeenCalled();
    expect(microphoneOwner()).toBeNull();
  });

  it("loads the installed model, wires the spotter and releases the runner on stop", async () => {
    const runner = fakeRunner();
    jest.mocked(openFastConformerRunner).mockResolvedValueOnce(runner);
    const { capture, options, started } = setup({ mode: "spotter", phrase: "subhanallah" });
    const pipeline = await startVoicePipeline(options);

    expect(openFastConformerRunner).toHaveBeenCalledWith({ dir: "model" });
    const listenerOptions = jest.mocked(createVoiceListener).mock.calls[0][0];
    expect(listenerOptions.runner).toBe(runner);
    expect(listenerOptions.minGapMs).toBe(VOICE_PHRASES.subhanallah.minMs);
    expect(listenerOptions.threshold()).toBe(0);

    const { feed, onStatus } = started();
    const pcm = new Float32Array(3);
    feed(pcm);
    expect(lastListener.feed).toHaveBeenCalledWith(pcm);
    onStatus({});
    expect(options.onInterrupted).not.toHaveBeenCalled();
    onStatus({ interrupted: true });
    expect(options.onInterrupted).toHaveBeenCalledTimes(1);

    pipeline.mute(250);
    expect(lastListener.mute).toHaveBeenCalledWith(250);
    await pipeline.stop();
    expect(runner.released).toBe(true);
    expect(capture.stop).toHaveBeenCalledTimes(1);
  });

  it("uses the caller's threshold when one is given", async () => {
    const { options } = setup({ mode: "spotter", phrase: "tahlil", threshold: () => -0.7 });
    const pipeline = await startVoicePipeline(options);
    const listenerOptions = jest.mocked(createVoiceListener).mock.calls[0][0];
    expect(listenerOptions.threshold()).toBe(-0.7);
    await pipeline.stop();
  });

  it("stops and reports a runtime failure from the model", async () => {
    const { capture, options } = setup({ mode: "spotter", phrase: "subhanallah" });
    await startVoicePipeline(options);
    const listenerOptions = jest.mocked(createVoiceListener).mock
      .calls[0][0] as VoiceListenerOptions & { onError: (e: unknown) => void };
    listenerOptions.onError(new Error("kernel crashed"));
    expect(options.onFailure).toHaveBeenCalledWith("engine-runtime");
    await Promise.resolve();
    expect(capture.stop).toHaveBeenCalledTimes(1);
    expect(lastListener.dispose).toHaveBeenCalledTimes(1);
  });

  it("releases a runner that finished loading after the mic was taken", async () => {
    const runner = fakeRunner();
    const opening = deferred<typeof runner>();
    jest.mocked(openFastConformerRunner).mockReturnValueOnce(opening.promise);
    const { capture, options } = setup({ mode: "spotter", phrase: "subhanallah" });
    const starting = startVoicePipeline(options).catch((e: unknown) => e);
    // Let the pipeline reach the model load.
    for (let i = 0; i < 5 && !jest.mocked(openFastConformerRunner).mock.calls.length; i++) {
      await Promise.resolve();
    }
    expect(openFastConformerRunner).toHaveBeenCalledTimes(1);

    const other = () => {};
    await claimMicrophone("dictation", other);
    expect(options.onInterrupted).toHaveBeenCalledTimes(1);

    opening.resolve(runner);
    const error = await starting;
    expect((error as PracticeError).code).toBe("interrupted");
    expect(runner.released).toBe(true);
    expect(createVoiceListener).not.toHaveBeenCalled();
    expect(capture.start).not.toHaveBeenCalled();
    expect(microphoneOwner()).toBe("dictation");
    releaseMicrophone(other);
  });
});
