import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import {
  __resetTrackingChangesForTests,
  onTrackingChanged,
  trackingChangeVersion,
} from "@/lib/sync/tracking-changes";

import {
  byteSizeOfKeyTree,
  isOversizedRowError,
  KeyedCollection,
  localWriteCount,
  migrateMonolithToShards,
  readJSON,
  removeKey,
  setWriteRebase,
  storageShardKey,
  writeJSON,
  writeJSONIfSafe,
} from "./store";

const CURSOR_WINDOW = new Error("Row too big to fit into CursorWindow requiredPos=0, totalRows=1");

const getItem = AsyncStorage.getItem as jest.Mock;
const setItem = AsyncStorage.setItem as jest.Mock;
const removeItem = AsyncStorage.removeItem as jest.Mock;

/** Leaves `key` in the "unreadable this session" set: read, delete and overwrite all fail. */
async function makeUnreadable(key: string) {
  getItem.mockRejectedValueOnce(CURSOR_WINDOW);
  removeItem.mockRejectedValueOnce(new Error("cannot delete"));
  setItem.mockRejectedValueOnce(new Error("cannot write"));
  await readJSON(key, null);
}

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetTrackingChangesForTests();
  getItem.mockClear();
});

describe("isOversizedRowError", () => {
  it("also matches a thrown string", () => {
    expect(isOversizedRowError("Row too big to fit into CursorWindow")).toBe(true);
    expect(isOversizedRowError(undefined)).toBe(false);
  });
});

describe("readJSON on a read failure that is not CursorWindow", () => {
  it("returns the fallback and leaves the row in place for the next read", async () => {
    await AsyncStorage.setItem("flaky", JSON.stringify({ kept: true }));
    getItem.mockRejectedValueOnce(new Error("database is locked"));

    expect(await readJSON("flaky", { empty: true })).toEqual({ empty: true });
    expect(await readJSON("flaky", { empty: true })).toEqual({ kept: true });
  });
});

describe("write rebase (MOB-Q-7)", () => {
  it("stores what the rebase maps a local write onto", async () => {
    const key = "@test/rebase-local";
    setWriteRebase(key, (mine) => ({ merged: true, mine }));

    await writeJSON(key, { a: 1 });

    expect(await readJSON(key, null)).toEqual({ merged: true, mine: { a: 1 } });
  });

  it("never rebases or counts a write that comes from sync", async () => {
    const key = "@test/rebase-sync";
    const rebase = jest.fn((mine: unknown) => mine);
    setWriteRebase(key, rebase);

    await writeJSON(key, { remote: true }, { fromSync: true });

    expect(rebase).not.toHaveBeenCalled();
    expect(localWriteCount(key)).toBe(0);
    expect(await readJSON(key, null)).toEqual({ remote: true });
  });

  it("stops rebasing once the rebase is cleared", async () => {
    const key = "@test/rebase-cleared";
    setWriteRebase(key, () => "rebased");
    setWriteRebase(key, null);

    await writeJSON(key, "mine");

    expect(await readJSON(key, null)).toBe("mine");
  });

  it("counts local writes per key", async () => {
    const key = "@test/count";
    expect(localWriteCount(key)).toBe(0);

    await writeJSON(key, 1);
    await writeJSON(key, 2);

    expect(localWriteCount(key)).toBe(2);
    expect(localWriteCount("@test/other-count")).toBe(0);
  });
});

describe("removeKey", () => {
  it("deletes the row, counts as a local write and drops a pending rebase", async () => {
    const key = "@test/remove";
    await writeJSON(key, "before");
    setWriteRebase(key, () => "rebased");

    await removeKey(key);

    expect(await AsyncStorage.getItem(key)).toBeNull();
    expect(localWriteCount(key)).toBe(2);
    await writeJSON(key, "after");
    expect(await readJSON(key, null)).toBe("after");
  });

  it("makes a row that was unreadable this session readable again", async () => {
    const key = "@test/remove-unreadable";
    await makeUnreadable(key);
    await AsyncStorage.setItem(key, JSON.stringify("ignored"));
    expect(await readJSON(key, "fallback")).toBe("fallback");

    await removeKey(key);
    await writeJSON(key, "fresh");

    expect(await readJSON(key, "fallback")).toBe("fresh");
  });
});

describe("sync change signal", () => {
  it("is raised by writes and removals of a prompt-sync key and its shards", async () => {
    const heard = jest.fn();
    onTrackingChanged(heard);

    await writeJSON(DB_KEYS.prayerLogs, {});
    await removeKey(DB_KEYS.prayerLogs);
    await writeJSONIfSafe(storageShardKey(DB_KEYS.fasting, "2026-11-30"), "fasted");

    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("is not raised by a sync write or a key outside prompt sync", async () => {
    await writeJSON(DB_KEYS.prayerLogs, {}, { fromSync: true });
    await writeJSON("@test/not-synced", 1);
    await removeKey("@test/not-synced");

    expect(trackingChangeVersion()).toBe(0);
  });
});

describe("KeyedCollection", () => {
  const collection = new KeyedCollection<{ name: string }>("@test/collection");

  it("upserts, reads, removes and clears entries", async () => {
    expect(await collection.get("a")).toBeUndefined();

    await expect(collection.upsert("a", { name: "A" })).resolves.toEqual({ name: "A" });
    await collection.upsert("b", { name: "B" });
    expect(await collection.get("a")).toEqual({ name: "A" });
    expect(await collection.getAll()).toEqual([{ name: "A" }, { name: "B" }]);

    await collection.remove("a");
    expect(await collection.get("a")).toBeUndefined();
    expect(await collection.getMap()).toEqual({ b: { name: "B" } });

    await collection.clear();
    expect(await collection.getAll()).toEqual([]);
    expect(await AsyncStorage.getItem("@test/collection")).toBeNull();
  });

  it("does not lose any of several concurrent writes", async () => {
    await Promise.all([
      collection.upsert("x", { name: "X" }),
      collection.upsert("y", { name: "Y" }),
      collection.mutate((map) => {
        map.z = { name: "Z" };
      }),
    ]);

    expect(Object.keys(await collection.getMap()).sort()).toEqual(["x", "y", "z"]);
  });
});

describe("byteSizeOfKeyTree", () => {
  it("skips a key that is unreadable this session without reading it", async () => {
    const base = "@test/size-unreadable";
    await AsyncStorage.setItem(base, "12345");
    await AsyncStorage.setItem(`${base}/a`, "123");
    await makeUnreadable(base);
    getItem.mockClear();

    expect(await byteSizeOfKeyTree(base)).toBe(3);
    expect(getItem).toHaveBeenCalledTimes(1);
  });

  it("counts a shard that disappeared after listing as empty", async () => {
    const base = "@test/size-vanished";
    await AsyncStorage.setItem(base, "12345");
    getItem.mockResolvedValueOnce(null);

    expect(await byteSizeOfKeyTree(base)).toBe(0);
  });

  it("keeps a shard that failed to read for another reason", async () => {
    const base = "@test/size-flaky";
    await AsyncStorage.setItem(base, "12");
    getItem.mockRejectedValueOnce(new Error("database is locked"));

    expect(await byteSizeOfKeyTree(base)).toBe(0);
    // Not dropped: the next sum reads it again.
    expect(await byteSizeOfKeyTree(base)).toBe(2);
  });
});

describe("migrateMonolithToShards", () => {
  it("splits the blob once when two callers race for the same base", async () => {
    const base = "@test/migrate-race";
    await AsyncStorage.setItem(base, JSON.stringify({ a: 1, b: 2 }));
    getItem.mockClear();

    await Promise.all([migrateMonolithToShards(base), migrateMonolithToShards(base)]);

    expect(getItem.mock.calls.filter(([key]) => key === base)).toHaveLength(1);
    expect(await readJSON(storageShardKey(base, "a"), null)).toBe(1);
    expect(await readJSON(storageShardKey(base, "b"), null)).toBe(2);
    expect(await AsyncStorage.getItem(base)).toBeNull();
  });

  it("leaves the blob in place on a read failure that is not CursorWindow", async () => {
    const base = "@test/migrate-flaky";
    await AsyncStorage.setItem(base, JSON.stringify({ a: 1 }));
    getItem.mockRejectedValueOnce(new Error("database is locked"));

    await migrateMonolithToShards(base);

    expect(await AsyncStorage.getItem(base)).toBe(JSON.stringify({ a: 1 }));
    expect(await AsyncStorage.getItem(storageShardKey(base, "a"))).toBeNull();
  });
});
