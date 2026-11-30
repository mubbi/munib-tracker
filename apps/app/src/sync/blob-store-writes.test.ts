import { SALAH_GUIDE_TOPICS } from "@munib-tracker/shared/content/salah-guide";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  __resetTrackingChangesForTests,
  hasUnsyncedTrackingChanges,
  withStorageChangesSuppressed,
} from "@/lib/sync/tracking-changes";
import { fastingStore } from "@/stores/fasting-store";
import { salahGuideProgressStore } from "@/stores/salah-guide-progress-store";

import {
  __resetBlobRebasesForTests,
  applyRemoteBlob,
  buildBlobRecords,
  reloadBlobStores,
} from "./blob-sync";

/**
 * MOB-Q-7: a store keeps its value in memory and saves the whole of it. Sync
 * merges remote data on disk and only reloads the stores afterwards, so a save
 * in between came from a copy that did not have the remote data yet.
 */

const T1 = "2026-07-01T00:00:00.000Z";
const T2 = "2026-07-02T00:00:00.000Z";
const T3 = "2026-07-03T00:00:00.000Z";

const [TOPIC_A, TOPIC_B, TOPIC_C] = SALAH_GUIDE_TOPICS.map((topic) => topic.id) as [
  string,
  string,
  string,
];

beforeEach(async () => {
  await AsyncStorage.clear();
  __resetBlobRebasesForTests();
  __resetTrackingChangesForTests();
  fastingStore.setState({ days: {}, isReady: false });
  salahGuideProgressStore.setState({ completedTopicIds: [], isReady: false });
});

describe("a store write between a sync merge and the store reload", () => {
  it("fasting: keeps the day another device added and the day the user just marked", async () => {
    await writeJSON(DB_KEYS.fasting, { Tue: "fasted" });
    await fastingStore.getState().load();
    await buildBlobRecords(T1);

    // Sync merges Monday (from another device) on disk. The store still holds { Tue }.
    await applyRemoteBlob("fasting", { value: { Mon: "fasted", Tue: "fasted" } }, T2);
    expect(fastingStore.getState().days).toEqual({ Tue: "fasted" });

    // Before the reload the user marks Wednesday.
    await fastingStore.getState().setStatus("Wed", "fasted");
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({
      Mon: "fasted",
      Tue: "fasted",
      Wed: "fasted",
    });

    await reloadBlobStores(["fasting"]);
    expect(fastingStore.getState().days).toEqual({ Mon: "fasted", Tue: "fasted", Wed: "fasted" });

    // The next push sends all three, with no removal invented for Monday.
    const pushed = (await buildBlobRecords(T3)).find((record) => record.entity === "fasting");
    expect(pushed?.data).toMatchObject({
      value: { Mon: "fasted", Tue: "fasted", Wed: "fasted" },
      itemMeta: { del: {} },
    });
  });

  it("fasting: a day the user clears in that window is cleared, the merged day stays", async () => {
    await writeJSON(DB_KEYS.fasting, { Tue: "fasted", Thu: "missed" });
    await fastingStore.getState().load();
    await buildBlobRecords(T1);
    await applyRemoteBlob(
      "fasting",
      { value: { Mon: "fasted", Tue: "fasted", Thu: "missed" } },
      T2,
    );

    await fastingStore.getState().setStatus("Tue", null);
    await fastingStore.getState().setStatus("Thu", "exempt");

    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({ Mon: "fasted", Thu: "exempt" });
  });

  it("fasting: a store write that lands while the merge is running is merged, not overwritten", async () => {
    await writeJSON(DB_KEYS.fasting, { Tue: "fasted" });
    await fastingStore.getState().load();
    await buildBlobRecords(T1);

    // The store saves right after the merge has read the key and before it writes.
    // (The AsyncStorage test double's methods are jest mocks: swap the implementation.)
    const getItemMock = AsyncStorage.getItem as jest.MockedFunction<typeof AsyncStorage.getItem>;
    const getItem = getItemMock.getMockImplementation() as typeof AsyncStorage.getItem;
    let fired = false;
    getItemMock.mockImplementation((key: string) => {
      const read = getItem(key);
      if (key === DB_KEYS.fasting && !fired) {
        fired = true;
        void fastingStore.getState().setStatus("Wed", "fasted");
      }
      return read;
    });
    try {
      await applyRemoteBlob("fasting", { value: { Mon: "fasted", Tue: "fasted" } }, T2);
    } finally {
      getItemMock.mockImplementation(getItem);
    }
    expect(fired).toBe(true);
    await reloadBlobStores(["fasting"]);

    const all = { Mon: "fasted", Tue: "fasted", Wed: "fasted" };
    expect(await readJSON(DB_KEYS.fasting, null)).toEqual(all);
    expect(fastingStore.getState().days).toEqual(all);
  });

  it("Salah guide progress (an id list): keeps the merged topic and the one just ticked", async () => {
    await writeJSON(DB_KEYS.salahGuideProgress, [TOPIC_A]);
    await salahGuideProgressStore.getState().load();
    await buildBlobRecords(T1);

    await applyRemoteBlob("salah_guide_progress", { value: [TOPIC_A, TOPIC_B] }, T2);
    await salahGuideProgressStore.getState().toggleTopic(TOPIC_C);
    expect(await readJSON(DB_KEYS.salahGuideProgress, null)).toEqual([TOPIC_A, TOPIC_B, TOPIC_C]);

    // And an un-tick in the same window removes only that topic.
    await salahGuideProgressStore.getState().toggleTopic(TOPIC_A);
    expect(await readJSON(DB_KEYS.salahGuideProgress, null)).toEqual([TOPIC_B, TOPIC_C]);

    await reloadBlobStores(["salah_guide_progress"]);
    expect(salahGuideProgressStore.getState().completedTopicIds).toEqual([TOPIC_B, TOPIC_C]);
  });

  it("writes normally again once the store has reloaded", async () => {
    await writeJSON(DB_KEYS.fasting, { Tue: "fasted" });
    await fastingStore.getState().load();
    await buildBlobRecords(T1);
    await applyRemoteBlob("fasting", { value: { Mon: "fasted", Tue: "fasted" } }, T2);
    await reloadBlobStores(["fasting"]);

    // A whole-value replacement (e.g. a restore) is stored as given.
    await writeJSON(DB_KEYS.fasting, { Sat: "fasted" });

    expect(await readJSON(DB_KEYS.fasting, null)).toEqual({ Sat: "fasted" });
  });
});

describe("sync signals while a blob is merged (MOB-Q-20)", () => {
  it("the merge's own write raises no signal; the user's edit of the same blob does", async () => {
    await writeJSON(DB_KEYS.fasting, { Tue: "fasted" });
    await fastingStore.getState().load();
    await buildBlobRecords(T1);
    __resetTrackingChangesForTests();

    // As the sync engine runs it: only the keys of the applied typed records are muted.
    await withStorageChangesSuppressed(async () => {
      await applyRemoteBlob("fasting", { value: { Mon: "fasted", Tue: "fasted" } }, T2);
      expect(hasUnsyncedTrackingChanges()).toBe(false);

      await fastingStore.getState().setStatus("Wed", "fasted");
      expect(hasUnsyncedTrackingChanges()).toBe(true);
    }, [DB_KEYS.prayerLogs]);
  });
});
