import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  compareTimes,
  isRemovedAfterAdd,
  pruneTombstones,
  TOMBSTONE_TTL_DAYS,
} from "../item-tombstones";
import { DB_KEYS } from "../keys";
import { readJSON } from "../store";
import { bookmarkAddedAt, mergeBookmarks } from "./bookmark-merge";
import { HadithRepository } from "./hadith-repository";
import { QuranRepository } from "./quran-repository";

interface Bm {
  id: string;
  key: string;
  createdAt: string;
  addedAt?: string;
}

const keyOf = (bm: Bm) => bm.key;
const NOW = Date.parse("2026-07-10T00:00:00.000Z");

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe("item tombstone helpers", () => {
  it("compares ISO times as instants, whatever their precision", () => {
    expect(compareTimes("2026-07-01T00:00:00Z", "2026-07-01T00:00:00.000Z")).toBe(0);
    expect(compareTimes("2026-07-01T00:00:01Z", "2026-07-01T00:00:00.500Z")).toBe(1);
  });

  it("a removal at or after the add removes; an unknown add is always older", () => {
    expect(isRemovedAfterAdd("2026-07-01T00:00:00.000Z", "2026-07-01T00:00:00.000Z")).toBe(true);
    expect(isRemovedAfterAdd("2026-07-02T00:00:00.000Z", "2026-07-01T00:00:00.000Z")).toBe(false);
    expect(isRemovedAfterAdd(undefined, "2020-01-01T00:00:00.000Z")).toBe(true);
    expect(isRemovedAfterAdd(undefined, undefined)).toBe(false);
  });

  it(`prunes markers older than ${TOMBSTONE_TTL_DAYS} days`, () => {
    expect(
      pruneTombstones({ a: "2025-12-01T00:00:00.000Z", b: "2026-07-01T00:00:00.000Z" }, NOW),
    ).toEqual({ b: "2026-07-01T00:00:00.000Z" });
  });
});

describe("mergeBookmarks with tombstones", () => {
  const a: Bm = { id: "a1", key: "a", createdAt: "2026-07-01T00:00:00.000Z" };
  const b: Bm = { id: "b1", key: "b", createdAt: "2026-07-01T00:00:00.000Z" };

  it("drops a bookmark removed (on either side) after it was added", () => {
    const local = { a, b };
    const fromRemote = mergeBookmarks(
      local,
      [a, b],
      keyOf,
      {
        remote: { a: "2026-07-02T00:00:00.000Z" },
      },
      NOW,
    );
    expect(Object.keys(fromRemote.merged)).toEqual(["b"]);
    expect(fromRemote.removed).toEqual({ a: "2026-07-02T00:00:00.000Z" });
    // The server copy still lists "a": push the removal.
    expect(fromRemote.differsFromRemote).toBe(true);

    const fromLocal = mergeBookmarks(
      { b },
      [a, b],
      keyOf,
      {
        local: { a: "2026-07-02T00:00:00.000Z" },
      },
      NOW,
    );
    expect(Object.keys(fromLocal.merged)).toEqual(["b"]);
    expect(fromLocal.differsFromRemote).toBe(true);
  });

  it("keeps a bookmark put back (addedAt) after its removal and clears the marker", () => {
    const restored = { ...a, addedAt: "2026-07-03T00:00:00.000Z" };
    const merged = mergeBookmarks(
      { a: restored },
      [],
      keyOf,
      {
        remote: { a: "2026-07-02T00:00:00.000Z" },
      },
      NOW,
    );
    expect(merged.merged).toEqual({ a: restored });
    expect(merged.removed).toEqual({});
    expect(bookmarkAddedAt(restored)).toBe("2026-07-03T00:00:00.000Z");
  });

  it("carries the later add time onto the winning record", () => {
    const remoteRestored = { ...a, addedAt: "2026-07-03T00:00:00.000Z" };
    const merged = mergeBookmarks({ a }, [remoteRestored], keyOf, {}, NOW);
    expect(merged.merged.a?.addedAt).toBe("2026-07-03T00:00:00.000Z");
    expect(merged.differsFromRemote).toBe(false);
  });

  it("matches the remote exactly when both sides agree", () => {
    const merged = mergeBookmarks(
      { a },
      [a],
      keyOf,
      {
        local: { b: "2026-07-02T00:00:00.000Z" },
        remote: { b: "2026-07-02T00:00:00.000Z" },
      },
      NOW,
    );
    expect(merged.differsFromRemote).toBe(false);
    expect(merged.removed).toEqual({ b: "2026-07-02T00:00:00.000Z" });
  });
});

describe("bookmark removals across devices", () => {
  it("a Qur'an bookmark removed here stays removed when an older list still has it", async () => {
    await QuranRepository.toggleBookmark(2, 255);
    const [bookmark] = await QuranRepository.getBookmarks();
    if (!bookmark) throw new Error("expected a bookmark");
    await QuranRepository.removeBookmark(2, 255);

    await QuranRepository.applyRemoteBookmarks([bookmark], "2999-01-01T00:00:00.000Z");

    await expect(QuranRepository.getBookmarks()).resolves.toEqual([]);
    expect(Object.keys(await QuranRepository.getBookmarksRemoved())).toEqual(["2:255"]);
    // Stamped now (not the remote watermark): the removal is pushed again.
    expect((await QuranRepository.getBookmarksUpdatedAt()) ?? "").not.toBe(
      "2999-01-01T00:00:00.000Z",
    );
  });

  it("a Qur'an bookmark removed on another device is removed here", async () => {
    await QuranRepository.toggleBookmark(2, 255);
    const [bookmark] = await QuranRepository.getBookmarks();
    const later = new Date(Date.parse(bookmark?.createdAt ?? "") + 1000).toISOString();

    await QuranRepository.applyRemoteBookmarks([], later, { "2:255": later });

    await expect(QuranRepository.getBookmarks()).resolves.toEqual([]);
    expect(await QuranRepository.getBookmarksUpdatedAt()).toBe(later);
  });

  it("an undo outranks the removal it undoes on another device", async () => {
    await QuranRepository.toggleBookmark(1, 1);
    const [bookmark] = await QuranRepository.getBookmarks();
    if (!bookmark) throw new Error("expected a bookmark");
    await QuranRepository.removeBookmark(1, 1);
    const removedAt = (await QuranRepository.getBookmarksRemoved())["1:1"];
    await new Promise((resolve) => setTimeout(resolve, 5));
    await QuranRepository.restoreBookmark(bookmark);

    // The other device already has the removal marker.
    await QuranRepository.applyRemoteBookmarks([], "2999-01-01T00:00:00.000Z", {
      "1:1": removedAt,
    });

    const [kept] = await QuranRepository.getBookmarks();
    expect(kept?.id).toBe(bookmark.id);
    expect(await readJSON(DB_KEYS.quranBookmarksRemoved, null)).toEqual({});
  });

  it("a hadith bookmark removed here stays removed when an older list still has it", async () => {
    const item = { id: "bukhari:1", collection: "bukhari", number: "1" };
    await HadithRepository.toggleBookmark(item);
    const [bookmark] = await HadithRepository.getBookmarks();
    if (!bookmark) throw new Error("expected a bookmark");
    await HadithRepository.removeBookmark(item.id);

    await HadithRepository.applyRemoteBookmarks([bookmark], "2999-01-01T00:00:00.000Z");

    await expect(HadithRepository.getBookmarks()).resolves.toEqual([]);
    expect(Object.keys(await HadithRepository.getBookmarksRemoved())).toEqual(["bukhari:1"]);
  });
});
