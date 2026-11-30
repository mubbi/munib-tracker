import { setPlatform } from "@/test-support/platform";

import {
  isPronunciationCheckAvailable,
  isPronunciationCheckPlatformAvailable,
} from "./availability";

const mockModels = { "tilawa-fastconformer": { webHosted: false } };
jest.mock("@/constants/recitation-models", () => ({
  get RECITATION_MODELS() {
    return mockModels;
  },
}));

const mockRuntimeSupported = jest.fn(() => true);
jest.mock("@/lib/speech/fastconformer", () => ({
  FASTCONFORMER_ENGINE: "tilawa-fastconformer",
  isFastConformerRuntimeSupported: () => mockRuntimeSupported(),
}));

let restore: () => void = () => {};

function onPlatform(OS: "ios" | "web", isTV = false): void {
  restore = setPlatform({ OS, isTV });
}

beforeEach(() => {
  mockModels["tilawa-fastconformer"].webHosted = false;
  mockRuntimeSupported.mockReset().mockReturnValue(true);
});

afterEach(() => {
  restore();
  restore = () => {};
});

describe("isPronunciationCheckAvailable", () => {
  it("is available on a phone with capture and an ONNX runtime", () => {
    onPlatform("ios");
    expect(isPronunciationCheckAvailable(true)).toBe(true);
  });

  it("is unavailable on TV", () => {
    onPlatform("ios", true);
    expect(isPronunciationCheckAvailable(true)).toBe(false);
    expect(mockRuntimeSupported).not.toHaveBeenCalled();
  });

  it("is unavailable without a capture path", () => {
    onPlatform("ios");
    expect(isPronunciationCheckAvailable(false)).toBe(false);
  });

  it("is unavailable without an ONNX runtime", () => {
    onPlatform("ios");
    mockRuntimeSupported.mockReturnValue(false);
    expect(isPronunciationCheckAvailable(true)).toBe(false);
  });

  it("is unavailable on web until the engine is web-hosted", () => {
    onPlatform("web");
    expect(isPronunciationCheckAvailable(true)).toBe(false);
    mockModels["tilawa-fastconformer"].webHosted = true;
    expect(isPronunciationCheckAvailable(true)).toBe(true);
  });
});

describe("isPronunciationCheckPlatformAvailable", () => {
  it("is available on a phone", () => {
    onPlatform("ios");
    expect(isPronunciationCheckPlatformAvailable()).toBe(true);
  });

  it("is unavailable on TV", () => {
    onPlatform("ios", true);
    expect(isPronunciationCheckPlatformAvailable()).toBe(false);
  });

  it("is available on web only once the engine is web-hosted", () => {
    onPlatform("web");
    expect(isPronunciationCheckPlatformAvailable()).toBe(false);
    mockModels["tilawa-fastconformer"].webHosted = true;
    expect(isPronunciationCheckPlatformAvailable()).toBe(true);
  });
});
