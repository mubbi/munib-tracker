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

describe("tracking change signal", () => {
  it("notifies listeners and stays unsynced until a sync covers the change", () => {
    const listener = jest.fn();
    const unsubscribe = onTrackingChanged(listener);
    expect(hasUnsyncedTrackingChanges()).toBe(false);

    markTrackingChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(hasUnsyncedTrackingChanges()).toBe(true);

    markTrackingSynced(trackingChangeVersion());
    expect(hasUnsyncedTrackingChanges()).toBe(false);

    unsubscribe();
    markTrackingChanged();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps edits made during a sync pending", () => {
    markTrackingChanged();
    const upTo = trackingChangeVersion(); // sync starts
    markTrackingChanged(); // edit lands mid-sync
    markTrackingSynced(upTo); // sync finishes
    expect(hasUnsyncedTrackingChanges()).toBe(true);
  });
});

describe("storage-write signals while sync writes (MOB-Q-20)", () => {
  it("mutes only the keys the sync block names", async () => {
    await withStorageChangesSuppressed(async () => {
      noteSyncedStorageWrite("prayer_logs");
      noteSyncedStorageWrite("prayer_logs/shard");
      expect(hasUnsyncedTrackingChanges()).toBe(false);

      // An unrelated local edit made meanwhile still asks for a push.
      noteSyncedStorageWrite("fasting");
      expect(hasUnsyncedTrackingChanges()).toBe(true);
    }, ["prayer_logs"]);
  });

  it("stops muting a key when the block ends, also when blocks overlap or throw", async () => {
    let release: () => void = () => undefined;
    const outer = withStorageChangesSuppressed(
      () => new Promise<void>((resolve) => (release = resolve)),
      ["a"],
    );
    await expect(
      withStorageChangesSuppressed(async () => {
        throw new Error("apply failed");
      }, ["a", "b"]),
    ).rejects.toThrow("apply failed");

    noteSyncedStorageWrite("a"); // still inside the outer block
    expect(hasUnsyncedTrackingChanges()).toBe(false);
    noteSyncedStorageWrite("b"); // its block is over
    expect(trackingChangeVersion()).toBe(1);

    release();
    await outer;
    noteSyncedStorageWrite("a");
    expect(trackingChangeVersion()).toBe(2);
  });

  it("mutes every key when no keys are given (a full local wipe)", async () => {
    await withStorageChangesSuppressed(async () => {
      noteSyncedStorageWrite("fasting");
      noteSyncedStorageWrite();
    });
    expect(hasUnsyncedTrackingChanges()).toBe(false);
    noteSyncedStorageWrite("fasting");
    expect(hasUnsyncedTrackingChanges()).toBe(true);
  });

  it("explicit changes always count, and a tracked write raises exactly one", async () => {
    await withStorageChangesSuppressed(async () => {
      markTrackingChanged();
    }, ["prayer_logs"]);
    expect(trackingChangeVersion()).toBe(1);

    await withTrackedWrite(async () => {
      noteSyncedStorageWrite("prayer_logs");
      noteSyncedStorageWrite("zikr_progress");
    });
    expect(trackingChangeVersion()).toBe(2);
  });
});
