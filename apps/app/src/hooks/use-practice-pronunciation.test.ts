import { act, renderHook, waitFor } from "@testing-library/react-native";

import {
  READ_CLEAR,
  READ_OTHER,
  READ_SKIPPED,
  toyLogprobs,
} from "@/test-support/quran-pronunciation";

import { usePracticePronunciation } from "./use-practice-pronunciation";

let mockMatrix = toyLogprobs(READ_CLEAR);
const mockRunner = {
  run: jest.fn(() => Promise.resolve(mockMatrix)),
  release: jest.fn(() => Promise.resolve()),
};
let mockListener: { status: string; manifest: { engine: string } | null } = {
  status: "ready",
  manifest: { engine: "tilawa-fastconformer" },
};

jest.mock("@/stores/quran-listener-store", () => ({
  useListenerState: () => mockListener,
  loadInstalledModel: jest.fn(() =>
    Promise.resolve({ manifest: { engine: "tilawa-fastconformer", version: "toy" }, assets: {} }),
  ),
}));
jest.mock("@/lib/speech/fastconformer", () => ({
  isFastConformerManifest: () => true,
  openFastConformerRunner: jest.fn(() => Promise.resolve(mockRunner)),
}));
jest.mock("@/lib/quran-pronunciation/pipeline", () => ({
  modelFromAssets: () => {
    const toy = jest.requireActual("@/test-support/quran-pronunciation");
    return { pieces: toy.TOY_PIECES, corpus: toy.TOY_CORPUS, version: "toy" };
  },
  // Every model frame voiced: the toy takes are all recitation.
  voicedFrames: () => new Uint8Array(64).fill(1),
}));
jest.mock("@/lib/quran-pronunciation/availability", () => ({
  isPronunciationCheckPlatformAvailable: () => true,
}));
jest.mock("@/lib/quran-pronunciation/calibration", () => {
  const actual = jest.requireActual("@/lib/quran-pronunciation/calibration");
  const toy = jest.requireActual("@/test-support/quran-pronunciation");
  return {
    ...actual,
    PINNED_CALIBRATION: {
      ...actual.PINNED_CALIBRATION,
      mode: "full",
      thresholds: toy.TOY_THRESHOLDS,
    },
  };
});

const TARGET = { arabic: "بِسْمِ رَبِّكَ قُلْ", words: ["بِسْمِ", "رَبِّكَ", "قُلْ"] };
const SECOND = new Float32Array(16_000);

async function takeOn(frames: readonly (number | null)[]) {
  mockMatrix = toyLogprobs(frames);
  const view = await renderHook(() => usePracticePronunciation(5));
  await act(async () => {
    view.result.current.beginTake();
    view.result.current.feed(SECOND);
    view.result.current.finishTake(2, TARGET);
  });
  await waitFor(() => expect(view.result.current.results[2]?.status).not.toBe("checking"));
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockListener = { status: "ready", manifest: { engine: "tilawa-fastconformer" } };
});

describe("usePracticePronunciation (D77)", () => {
  it("assesses the practice take with the calibrated pronunciation pass", async () => {
    const view = await takeOn(READ_CLEAR);
    expect(view.result.current.available).toBe(true);
    expect(view.result.current.results[2]).toMatchObject({
      status: "ok",
      partial: false,
      verdicts: [{ state: "clear" }, { state: "clear" }, { state: "clear" }],
    });
    expect(mockRunner.run).toHaveBeenCalledWith(expect.any(Float32Array));
  });

  it("flags a skipped word", async () => {
    const view = await takeOn(READ_SKIPPED);
    const result = view.result.current.results[2];
    expect(result?.status === "ok" && result.verdicts[1].state).toBe("listen-again");
  });

  it("reports a take that isn't this ayah", async () => {
    const view = await takeOn(READ_OTHER);
    expect(view.result.current.results[2]).toEqual({ status: "no-fit", reason: "not-heard" });
  });

  it("does nothing for a take too short to judge", async () => {
    const view = await renderHook(() => usePracticePronunciation(5));
    await act(async () => {
      view.result.current.beginTake();
      view.result.current.feed(new Float32Array(1_000));
      view.result.current.finishTake(2, TARGET);
    });
    expect(view.result.current.results[2]).toBeUndefined();
    expect(mockRunner.run).not.toHaveBeenCalled();
  });

  it("is unavailable (and keeps no audio) with a non-FastConformer listener", async () => {
    mockListener = { status: "ready", manifest: { engine: "tilawa-zipformer" } };
    const view = await renderHook(() => usePracticePronunciation(5));
    expect(view.result.current.available).toBe(false);
    await act(async () => {
      view.result.current.beginTake();
      view.result.current.feed(SECOND);
      view.result.current.finishTake(2, TARGET);
    });
    expect(view.result.current.results[2]).toBeUndefined();
    expect(mockRunner.run).not.toHaveBeenCalled();
  });

  it("clears an ayah's result and releases the session on unmount", async () => {
    const view = await takeOn(READ_CLEAR);
    await act(async () => view.result.current.clear(2));
    expect(view.result.current.results[2]).toBeUndefined();
    await act(async () => {
      await view.unmount();
    });
    await waitFor(() => expect(mockRunner.release).toHaveBeenCalled());
  });
});
