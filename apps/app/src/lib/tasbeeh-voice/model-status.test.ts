import type { ListenerState } from "@/lib/quran-companion/model/download-job";
import type { RecitationModelManifest } from "@/lib/quran-companion/model/types";

import { downloadFraction, voiceModelStatus } from "./model-status";

const FAST = "tilawa-fastconformer" as const;
const ZIP = "tilawa-zipformer" as const;

function manifest(engine: typeof FAST | typeof ZIP): RecitationModelManifest {
  return { engine, version: "1" } as RecitationModelManifest;
}

function listener(overrides: Partial<ListenerState> = {}): ListenerState {
  return {
    status: "not-downloaded",
    engine: FAST,
    manifest: null,
    bytesDone: 0,
    bytesTotal: 0,
    error: null,
    ...overrides,
  };
}

describe("voiceModelStatus", () => {
  it.each<[string, Partial<ListenerState>, string]>([
    ["unsupported runtime", { status: "unsupported" }, "unsupported"],
    ["FastConformer downloading", { status: "downloading", engine: FAST }, "downloading"],
    ["FastConformer verifying", { status: "verifying", engine: FAST }, "downloading"],
    ["another engine downloading", { status: "downloading", engine: ZIP }, "other-engine"],
    ["FastConformer installed", { status: "ready", manifest: manifest(FAST) }, "ready"],
    ["FastConformer install failed", { status: "failed", manifest: manifest(FAST) }, "failed"],
    [
      "FastConformer files present but not ready",
      { status: "not-downloaded", manifest: manifest(FAST) },
      "missing",
    ],
    ["another engine installed", { status: "ready", manifest: manifest(ZIP) }, "other-engine"],
    ["first FastConformer download failed", { status: "failed", engine: FAST }, "failed"],
    ["another engine failed with nothing installed", { status: "failed", engine: ZIP }, "missing"],
    ["nothing installed", { status: "not-downloaded", engine: FAST }, "missing"],
  ])("%s", (_label, overrides, expected) => {
    expect(voiceModelStatus(listener(overrides))).toBe(expected);
  });
});

describe("downloadFraction", () => {
  it("is 0 before the total size is known", () => {
    expect(downloadFraction(listener({ bytesDone: 10, bytesTotal: 0 }))).toBe(0);
  });

  it("is the done / total ratio mid-download", () => {
    expect(downloadFraction(listener({ bytesDone: 25, bytesTotal: 100 }))).toBe(0.25);
  });

  it("is clamped to [0, 1]", () => {
    expect(downloadFraction(listener({ bytesDone: 150, bytesTotal: 100 }))).toBe(1);
    expect(downloadFraction(listener({ bytesDone: -5, bytesTotal: 100 }))).toBe(0);
  });
});
