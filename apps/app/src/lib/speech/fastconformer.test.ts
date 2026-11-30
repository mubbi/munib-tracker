import { enginePlatform, isEngineRuntimeSupported } from "@/lib/quran-companion/engine/tilawa";
import { PracticeError } from "@/lib/quran-companion/error-codes";

import {
  FASTCONFORMER_ENGINE,
  FASTCONFORMER_VERSION,
  isFastConformerManifest,
  isFastConformerRuntimeSupported,
  openFastConformerRunner,
} from "./fastconformer";

jest.mock("@/lib/quran-companion/engine/tilawa", () => ({
  isEngineRuntimeSupported: jest.fn(() => false),
  enginePlatform: { loadOrt: jest.fn(), createSession: jest.fn() },
}));

const mockSupported = isEngineRuntimeSupported as jest.Mock;
const mockLoadOrt = enginePlatform.loadOrt as jest.Mock;
const mockCreateSession = enginePlatform.createSession as jest.Mock;

const ASSETS = { json: {}, modelPath: "/fc.onnx" };

beforeEach(() => {
  mockSupported.mockReset().mockReturnValue(false);
  mockLoadOrt.mockReset();
  mockCreateSession.mockReset();
});

describe("isFastConformerRuntimeSupported", () => {
  it("mirrors the engine runtime check", () => {
    expect(isFastConformerRuntimeSupported()).toBe(false);
    mockSupported.mockReturnValue(true);
    expect(isFastConformerRuntimeSupported()).toBe(true);
  });
});

describe("isFastConformerManifest", () => {
  it("accepts only the pinned FastConformer build", () => {
    expect(
      isFastConformerManifest({
        engine: FASTCONFORMER_ENGINE,
        version: FASTCONFORMER_VERSION,
      } as never),
    ).toBe(true);
    expect(
      isFastConformerManifest({ engine: FASTCONFORMER_ENGINE, version: "0.0.0-old" } as never),
    ).toBe(false);
    expect(
      isFastConformerManifest({
        engine: "tilawa-zipformer",
        version: FASTCONFORMER_VERSION,
      } as never),
    ).toBe(false);
    expect(isFastConformerManifest(null)).toBe(false);
    expect(isFastConformerManifest(undefined)).toBe(false);
  });
});

describe("openFastConformerRunner", () => {
  it("throws runtime-unsupported without loading ORT", async () => {
    const promise = openFastConformerRunner(ASSETS);
    await expect(promise).rejects.toBeInstanceOf(PracticeError);
    await expect(promise).rejects.toMatchObject({ code: "runtime-unsupported" });
    expect(mockLoadOrt).not.toHaveBeenCalled();
  });

  it("opens a runner over the platform session", async () => {
    mockSupported.mockReturnValue(true);
    const ort = { Tensor: jest.fn((type, data, dims) => ({ type, data, dims })) };
    const logprobs = new Float32Array([0.5, 0.25]);
    const session = {
      outputNames: ["log_probs"],
      run: jest.fn(async () => ({ log_probs: { dims: [1, 1, 2], data: logprobs } })),
    };
    mockLoadOrt.mockResolvedValue(ort);
    mockCreateSession.mockResolvedValue(session);

    const runner = await openFastConformerRunner(ASSETS);
    expect(mockCreateSession).toHaveBeenCalledWith(ort, ASSETS);
    await expect(runner.run(new Float32Array(4))).resolves.toEqual({
      logprobs,
      timeSteps: 1,
      vocabSize: 2,
    });
  });
});
