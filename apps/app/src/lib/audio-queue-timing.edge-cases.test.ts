import { DB_KEYS } from "@/db/keys";
import type { AudioTrack } from "@/providers/audio-player-provider";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import { buildAudioTrack } from "@/test-support/fixtures/audio";

import { locateQueuePosition } from "./audio-queue-timing";

/** Fresh module state (duration cache) with its own in-memory AsyncStorage. */
function load() {
  let subject!: typeof import("./audio-queue-timing");
  let store!: typeof import("@/db/store");
  let storage!: { setItem: jest.Mock };
  jest.isolateModules(() => {
    storage = require("@react-native-async-storage/async-storage").default;
    store = require("@/db/store");
    subject = require("./audio-queue-timing");
  });
  return { ...subject, store, storage };
}

const headWithLength = (bytes: string) =>
  fakeResponse("", { headers: { "content-length": bytes } });

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("locateQueuePosition with holes in the queue", () => {
  const first = buildAudioTrack({ id: "a" });
  const second = buildAudioTrack({ id: "b" });

  it("skips a missing track and keeps locating in the next one", () => {
    const queue = [undefined, first, second] as unknown as AudioTrack[];
    expect(locateQueuePosition(queue, 15, { a: 10, b: 20 })).toEqual({ index: 2, offset: 5 });
  });

  it("falls back to the last slot when the final track is missing", () => {
    const queue = [first, undefined] as unknown as AudioTrack[];
    expect(locateQueuePosition(queue, 50, { a: 10 })).toEqual({ index: 1, offset: 0 });
  });
});

describe("estimateDurationFromUri edge cases", () => {
  it("returns a non-finite estimate for a 0 kbps path without caching it", async () => {
    mockFetch(headWithLength("1000"));
    const uri = "https://everyayah.com/data/Broken_0kbps/001001.mp3";
    const { estimateDurationFromUri, getCachedTrackDuration, store } = load();
    await expect(estimateDurationFromUri(uri)).resolves.toBe(Number.POSITIVE_INFINITY);
    await flush();
    expect(getCachedTrackDuration(uri)).toBeUndefined();
    await expect(store.readJSON(DB_KEYS.audioDurationCache, {})).resolves.toEqual({});
  });

  it("does not persist the same estimate twice for concurrent HEAD requests", async () => {
    mockFetch(headWithLength("80000"));
    const uri = "https://everyayah.com/data/Same_64kbps/001001.mp3";
    const { estimateDurationFromUri, getCachedTrackDuration, store } = load();
    const updateSpy = jest.spyOn(store, "updateJSON");
    await expect(
      Promise.all([estimateDurationFromUri(uri), estimateDurationFromUri(uri)]),
    ).resolves.toEqual([10, 10]);
    await flush();
    expect(getCachedTrackDuration(uri)).toBe(10);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it("replaces an estimate that a concurrent request measured differently", async () => {
    mockFetch(headWithLength("80000"), headWithLength("160000"));
    const uri = "https://everyayah.com/data/Diff_64kbps/001001.mp3";
    const { estimateDurationFromUri, getCachedTrackDuration, store } = load();
    const updateSpy = jest.spyOn(store, "updateJSON");
    await expect(
      Promise.all([estimateDurationFromUri(uri), estimateDurationFromUri(uri)]),
    ).resolves.toEqual([10, 20]);
    await flush();
    expect(getCachedTrackDuration(uri)).toBe(20);
    expect(updateSpy).toHaveBeenCalledTimes(2);
  });
});
