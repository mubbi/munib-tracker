import { RECITATION_MODELS } from "@/constants/recitation-models";
import {
  downloadPercent,
  initialListenerState,
  isListenerUsable,
  isRunnable,
  listenerReducer,
} from "./download-job";
import type { RecitationModelManifest } from "./types";

const spec = RECITATION_MODELS["tilawa-zipformer"];
const manifest: RecitationModelManifest = {
  engine: "tilawa-zipformer",
  version: spec.version,
  files: spec.files.map(({ fileName, bytes, sha256, md5 }) => ({ fileName, bytes, sha256, md5 })),
  downloadedAt: "2026-11-17T00:00:00.000Z",
};
/** An older revision on the same `@tilawa/core` major: still runs until updated. */
const OLDER_SAME_MAJOR = "2.4.0+tilawa-v3-lite-c16-l256-int8@1+ref-v3";
/** The 0.4.0 Zipformer files (D92): cannot run on the 2.x engine. */
const OTHER_MAJOR = "0.4.0+zipformer-a0w-ep1-a0.5+corpus-v0.3.0";

describe("listener state machine (§9.5 Card 1)", () => {
  const start = initialListenerState("tilawa-zipformer");

  it("downloads, verifies, and becomes ready", () => {
    let s = listenerReducer(start, { type: "start", engine: "tilawa-zipformer", bytesTotal: 100 });
    s = listenerReducer(s, { type: "progress", bytesDone: 40, bytesTotal: 100 });
    expect(downloadPercent(s)).toBe(40);
    s = listenerReducer(s, { type: "verifying" });
    expect(s.status).toBe("verifying");
    s = listenerReducer(s, { type: "done", manifest });
    expect(s.status).toBe("ready");
    expect(isListenerUsable(s)).toBe(true);
  });

  it("cancel returns to not downloaded", () => {
    let s = listenerReducer(start, { type: "start", engine: "tilawa-zipformer", bytesTotal: 100 });
    s = listenerReducer(s, { type: "cancelled" });
    expect(s.status).toBe("not-downloaded");
  });

  it("a checksum mismatch needs another try", () => {
    let s = listenerReducer(start, { type: "start", engine: "tilawa-zipformer", bytesTotal: 100 });
    s = listenerReducer(s, { type: "failed", code: "checksum-mismatch" });
    expect(s).toMatchObject({ status: "failed", error: "checksum-mismatch" });
  });

  it("a failed update keeps the old file usable", () => {
    let s = listenerReducer(start, {
      type: "loaded",
      manifest: { ...manifest, version: OLDER_SAME_MAJOR },
      present: true,
      engine: "tilawa-zipformer",
    });
    expect(s.status).toBe("update-available");
    s = listenerReducer(s, { type: "start", engine: "tilawa-zipformer", bytesTotal: 100 });
    s = listenerReducer(s, { type: "failed", code: "no-connection" });
    expect(s.status).toBe("update-available");
    expect(isListenerUsable(s)).toBe(true);
  });

  it("an evicted file (manifest without files) reads as not downloaded, without an error", () => {
    const s = listenerReducer(start, {
      type: "loaded",
      manifest,
      present: false,
      engine: "tilawa-zipformer",
    });
    expect(s).toMatchObject({ status: "not-downloaded", error: null });
  });

  it("files from another @tilawa/core major read as not downloaded and never run", () => {
    const old = { ...manifest, version: OTHER_MAJOR };
    expect(isRunnable(old)).toBe(false);
    expect(isRunnable(manifest)).toBe(true);
    expect(isRunnable({ ...manifest, version: OLDER_SAME_MAJOR })).toBe(true);
    expect(isRunnable(null)).toBe(false);
    const s = listenerReducer(start, {
      type: "loaded",
      manifest: old,
      present: true,
      engine: "tilawa-zipformer",
    });
    expect(s).toMatchObject({ status: "not-downloaded", manifest: null, error: null });
    expect(isListenerUsable(s)).toBe(false);
  });

  it("pins every file to an immutable source with checksums", () => {
    // A release tag, an exact npm version, or a versioned tilawa.dev/v3 path.
    const pinned =
      /^https:\/\/(github\.com\/yazinsai\/tilawa\/releases\/download\/[^/]+\/|(cdn\.jsdelivr\.net\/npm|unpkg\.com)\/@tilawa\/core@\d+\.\d+\.\d+\/|tilawa\.dev\/v3\/(models|reference)\/)/;
    for (const engine of Object.values(RECITATION_MODELS)) {
      for (const f of engine.files) {
        expect(f.url).toMatch(pinned);
        expect(f.url).not.toMatch(/latest/);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.md5).toMatch(/^[0-9a-f]{32}$/);
      }
    }
  });
});

describe("listener state machine edge transitions", () => {
  const start = initialListenerState("tilawa-zipformer");
  const ready = listenerReducer(start, {
    type: "loaded",
    manifest,
    present: true,
    engine: "tilawa-zipformer",
  });
  const stale = { ...manifest, version: OLDER_SAME_MAJOR };

  it("marks platforms without a runtime unsupported", () => {
    expect(listenerReducer(start, { type: "unsupported" }).status).toBe("unsupported");
  });

  it("ignores progress outside a download", () => {
    expect(listenerReducer(ready, { type: "progress", bytesDone: 1, bytesTotal: 2 })).toBe(ready);
  });

  it("cancelling an update returns to update-available", () => {
    const loaded = listenerReducer(start, {
      type: "loaded",
      manifest: stale,
      present: true,
      engine: "tilawa-zipformer",
    });
    const downloading = listenerReducer(loaded, {
      type: "start",
      engine: "tilawa-zipformer",
      bytesTotal: 1,
    });
    expect(listenerReducer(downloading, { type: "cancelled" }).status).toBe("update-available");
  });

  it("cancelling a re-download of a current file stays ready", () => {
    const downloading = listenerReducer(ready, {
      type: "start",
      engine: "tilawa-zipformer",
      bytesTotal: 1,
    });
    expect(listenerReducer(downloading, { type: "cancelled" }).status).toBe("ready");
  });

  it("a checksum mismatch during an update fails even with an old file", () => {
    expect(listenerReducer(ready, { type: "failed", code: "checksum-mismatch" }).status).toBe(
      "failed",
    );
  });

  it("deleting resets to not downloaded", () => {
    expect(listenerReducer(ready, { type: "deleted" })).toEqual(start);
  });

  it("ignores unknown actions", () => {
    expect(listenerReducer(ready, { type: "nope" } as never)).toBe(ready);
  });

  it.each([
    [{ bytesDone: 5, bytesTotal: 0 }, 0],
    [{ bytesDone: 150, bytesTotal: 100 }, 100],
    [{ bytesDone: -5, bytesTotal: 100 }, 0],
  ])("downloadPercent(%o) is %i", (bytes, expected) => {
    expect(downloadPercent({ ...start, ...bytes })).toBe(expected);
  });

  it("a ready state without a manifest is not usable", () => {
    expect(isListenerUsable({ ...start, status: "ready" })).toBe(false);
  });
});
