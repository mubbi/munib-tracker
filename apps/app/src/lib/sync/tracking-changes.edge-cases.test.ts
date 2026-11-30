import {
  __resetTrackingChangesForTests,
  hasUnsyncedTrackingChanges,
  markTrackingChanged,
  markTrackingSynced,
  noteSyncedStorageWrite,
  onTrackingChanged,
  trackingChangeVersion,
  withStorageChangesSuppressed,
  withTrackedWrite,
} from "@/lib/sync/tracking-changes";

beforeEach(() => __resetTrackingChangesForTests());

describe("scoped storage-write suppression", () => {
  it("mutes shards of a named base key, but not a key that only shares its prefix", async () => {
    await withStorageChangesSuppressed(async () => {
      noteSyncedStorageWrite("quran_cache/en%3A1");
      expect(trackingChangeVersion()).toBe(0);

      noteSyncedStorageWrite("quran_cache_other");
      expect(trackingChangeVersion()).toBe(1);
    }, ["quran_cache"]);
  });

  it("does not treat a leading slash as a shard of an empty base", async () => {
    await withStorageChangesSuppressed(async () => {
      noteSyncedStorageWrite("/fasting");
    }, [""]);
    expect(trackingChangeVersion()).toBe(1);
  });

  it("keeps a key muted until every nested block naming it has ended", async () => {
    await withStorageChangesSuppressed(async () => {
      await withStorageChangesSuppressed(async () => {
        noteSyncedStorageWrite("prayer_logs");
      }, ["prayer_logs"]);
      // The inner block is over, the outer one still owns the key.
      noteSyncedStorageWrite("prayer_logs");
      expect(trackingChangeVersion()).toBe(0);
    }, ["prayer_logs"]);

    noteSyncedStorageWrite("prayer_logs");
    expect(trackingChangeVersion()).toBe(1);
  });

  it("unmutes a key named twice in one block once that block ends", async () => {
    await withStorageChangesSuppressed(async () => {
      noteSyncedStorageWrite("fasting");
    }, ["fasting", "fasting"]);
    expect(trackingChangeVersion()).toBe(0);

    noteSyncedStorageWrite("fasting");
    expect(trackingChangeVersion()).toBe(1);
  });

  it("leaves no stale mute when module state is reset while a block runs", async () => {
    await withStorageChangesSuppressed(async () => {
      __resetTrackingChangesForTests();
    }, ["fasting"]);

    noteSyncedStorageWrite("fasting");
    expect(trackingChangeVersion()).toBe(1);
  });

  it("returns the task's result from a scoped block", async () => {
    await expect(withStorageChangesSuppressed(async () => 42, ["a"])).resolves.toBe(42);
  });
});

describe("tracked writes", () => {
  it("raises no change when the write fails, and unmutes afterwards", async () => {
    const heard = jest.fn();
    onTrackingChanged(heard);

    await expect(
      withTrackedWrite(async () => {
        throw new Error("disk full");
      }),
    ).rejects.toThrow("disk full");
    expect(heard).not.toHaveBeenCalled();

    noteSyncedStorageWrite("fasting");
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("returns the task's result", async () => {
    await expect(withTrackedWrite(async () => "saved")).resolves.toBe("saved");
    expect(trackingChangeVersion()).toBe(1);
  });
});

describe("synced watermark", () => {
  it("never moves back when an older sync finishes after a newer one", () => {
    markTrackingChanged();
    markTrackingChanged();
    markTrackingChanged();
    markTrackingSynced(3);
    expect(hasUnsyncedTrackingChanges()).toBe(false);

    markTrackingSynced(1);
    expect(hasUnsyncedTrackingChanges()).toBe(false);
  });

  it("stops notifying a listener after it unsubscribes", () => {
    const heard = jest.fn();
    const off = onTrackingChanged(heard);
    markTrackingChanged();
    off();
    markTrackingChanged();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
