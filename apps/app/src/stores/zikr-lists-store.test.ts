import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  __resetZikrListsForTests,
  addListItems,
  getZikrListsSnapshot,
  toggleHiddenItem,
} from "@/lib/zikr-lists";
import {
  buildCustomAdhkar,
  buildCustomZikrList,
  buildZikrListCustomization,
} from "@/test-support/fixtures/zikr";
import { resetZikrListsStores } from "@/test-support/store";

import { customAdhkarStore } from "./custom-adhkar-store";
import {
  ADHKAR_DAY_RETENTION_DAYS,
  ensureZikrListsLoaded,
  zikrListsStore,
} from "./zikr-lists-store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const { requestReminderReschedule: mockReschedule } = jest.requireMock(
  "@/lib/notifications/reschedule",
) as { requestReminderReschedule: jest.Mock };

const state = () => zikrListsStore.getState();
const stored = () => readJSON<Record<string, Record<string, unknown>>>(DB_KEYS.zikrLists, {});

beforeEach(async () => {
  await AsyncStorage.clear();
  await resetZikrListsStores();
  mockReschedule.mockClear();
});

afterAll(() => __resetZikrListsForTests());

describe("load", () => {
  it("keeps well-formed records and drops malformed synced ones", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      "category:morning": {
        kind: "category",
        categoryId: "morning",
        hidden: ["m1", 7],
        targets: { m2: 4.6, bad: "x" },
        extras: ["zikr:e1", "nope"],
        updatedAt: "2026-07-02T00:00:00.000Z",
      },
      "category:after_prayer": {
        kind: "category",
        categoryId: "after_prayer",
        extras: ["custom:own"],
        afterSalah: {
          "after_prayer~custom:own": {
            prayers: ["fajr", "sunrise", 3],
            prayerTargets: { fajr: 3, tahajjud: 2 },
            optional: "yes",
          },
          "after_prayer~custom:empty": { prayers: [] },
        },
        updatedAt: "2026-07-02T00:00:00.000Z",
      },
      "category:unknown": { kind: "category", categoryId: "not-a-list" },
      zlist_b: { kind: "list", id: "zlist_b", title: "B", createdAt: "2026-07-03T00:00:00.000Z" },
      zlist_a: {
        kind: "list",
        id: "zlist_a",
        title: "A",
        items: [{ ref: "custom:own", target: 0 }, { ref: "bad" }, null],
        createdAt: "2026-07-01T00:00:00.000Z",
      },
      junk: 5,
    });

    await state().load();

    expect(state().isReady).toBe(true);
    expect(state().customizations).toEqual({
      morning: {
        categoryId: "morning",
        hidden: ["m1"],
        targets: { m2: 4 },
        extras: ["zikr:e1"],
        updatedAt: "2026-07-02T00:00:00.000Z",
      },
      // Only known salah and finite targets survive; an empty entry is dropped.
      after_prayer: {
        categoryId: "after_prayer",
        hidden: [],
        targets: {},
        extras: ["custom:own"],
        afterSalah: {
          "after_prayer~custom:own": { prayers: ["fajr"], prayerTargets: { fajr: 3 } },
        },
        updatedAt: "2026-07-02T00:00:00.000Z",
      },
    });
    expect(state().lists.map((list) => list.id)).toEqual(["zlist_a", "zlist_b"]);
    expect(state().lists[0]?.items).toEqual([{ ref: "custom:own", target: 1 }]);
  });

  it("loads the personal adhkar a list can hold, too", async () => {
    await writeJSON(DB_KEYS.customAdhkar, { own: buildCustomAdhkar({ id: "own" }) });
    await ensureZikrListsLoaded();
    expect(state().isReady).toBe(true);
    expect(getZikrListsSnapshot().adhkar.map((item) => item.id)).toEqual(["own"]);
  });
});

describe("built-in list edits", () => {
  it("creates the customization on first edit, persists and publishes it", async () => {
    const before = state().version;
    await state().editCategory("evening", (draft) => toggleHiddenItem(draft, "e1"));

    expect(state().customizations.evening).toMatchObject({ categoryId: "evening", hidden: ["e1"] });
    expect(getZikrListsSnapshot().customizations.evening?.hidden).toEqual(["e1"]);
    expect(state().version).toBe(before + 1);
    expect(await stored()).toEqual({
      "category:evening": expect.objectContaining({ kind: "category", hidden: ["e1"] }),
    });
  });

  it("keeps both of two quick edits (the second sees the first at once)", async () => {
    const first = state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m1"));
    const second = state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m2"));
    // Already in memory before either write lands.
    expect(state().customizations.morning?.hidden).toEqual(["m1", "m2"]);
    await Promise.all([first, second]);
    expect((await stored())["category:morning"]).toMatchObject({ hidden: ["m1", "m2"] });
  });

  it("drops an edit whose write failed, keeping the ones that were stored", async () => {
    await state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m1"));
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    const failed = state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m2"));
    const queued = state().editCategory("evening", (draft) => toggleHiddenItem(draft, "e1"));

    await expect(failed).rejects.toThrow("disk full");
    await queued;
    await state().load();

    expect(state().customizations.morning?.hidden).toEqual(["m1"]);
    expect(state().customizations.evening?.hidden).toEqual(["e1"]);
  });

  it("resets a list back to its default", async () => {
    zikrListsStore.setState({ customizations: { morning: buildZikrListCustomization() } });
    await state().editCategory("morning", (draft) => ({ ...draft, targets: { m1: 9 } }));

    await state().resetCategory("morning");

    expect(state().customizations).toEqual({});
    expect(getZikrListsSnapshot().customizations).toEqual({});
    expect(await stored()).toEqual({});
  });
});

describe("custom lists", () => {
  it("creates a list with a trimmed title and publishes it", async () => {
    const list = await state().createList("  After Salah  ", [{ ref: "zikr:m1", target: 3 }]);

    expect(list).toMatchObject({ title: "After Salah", items: [{ ref: "zikr:m1", target: 3 }] });
    expect(list.id).toMatch(/^zlist/);
    expect(getZikrListsSnapshot().lists).toEqual([list]);
    expect(await stored()).toEqual({ [list.id]: expect.objectContaining({ kind: "list" }) });
  });

  it("edits a list in place and ignores a list that is gone", async () => {
    const list = await state().createList("Mine");

    await state().editList(list.id, (draft) =>
      addListItems({ ...draft, title: " Renamed " }, [{ ref: "custom:own", target: 2 }]),
    );
    await state().editList("zlist_gone", (draft) => ({ ...draft, title: "x" }));

    expect(state().lists).toEqual([
      expect.objectContaining({
        id: list.id,
        title: "Renamed",
        items: [{ ref: "custom:own", target: 2 }],
      }),
    ]);
  });

  it("deletes a list and restores it under the same id on undo", async () => {
    const list = await state().createList("Mine");

    const deleted = await state().deleteList(list.id);
    expect(state().lists).toEqual([]);
    expect(await stored()).toEqual({});

    await state().restoreList(deleted ?? buildCustomZikrList());
    expect(state().lists.map((entry) => entry.id)).toEqual([list.id]);
    expect(Object.keys(await stored())).toEqual([list.id]);
  });

  it("does not restore a list twice", async () => {
    const list = await state().createList("Mine");
    await state().restoreList(list);
    expect(state().lists).toHaveLength(1);
  });
});

it("re-publishes when a personal zikr changes", async () => {
  const before = state().version;
  customAdhkarStore.setState({ items: [buildCustomAdhkar({ id: "own", title: "Edited" })] });

  expect(state().version).toBe(before + 1);
  expect(getZikrListsSnapshot().adhkar).toEqual([expect.objectContaining({ title: "Edited" })]);
});

describe("placing a personal zikr", () => {
  it("puts it in exactly the lists picked and takes it out of the others", async () => {
    const list = await state().createList("Night");
    const other = await state().createList("Travel", [{ ref: "custom:own", target: 2 }]);
    await state().editCategory("evening", (draft) => ({ ...draft, extras: ["custom:own"] }));

    await state().placeAdhkar(
      "own",
      { categories: ["morning", "after_prayer"], lists: [list.id], afterSalahPrayers: ["witr"] },
      5,
    );

    const { customizations, lists } = state();
    expect(customizations.morning?.extras).toEqual(["custom:own"]);
    expect(customizations.evening?.extras).toEqual([]);
    expect(customizations.after_prayer?.afterSalah).toEqual({
      "after_prayer~custom:own": { prayers: ["witr"] },
    });
    // Lists it never touched get no record.
    expect(customizations.before_sleep).toBeUndefined();
    expect(lists.find((l) => l.id === list.id)?.items).toEqual([{ ref: "custom:own", target: 5 }]);
    expect(lists.find((l) => l.id === other.id)?.items).toEqual([]);
    expect(Object.keys(await stored()).sort()).toEqual(
      ["category:after_prayer", "category:evening", "category:morning", list.id, other.id].sort(),
    );
  });

  it("writes nothing when the placement is unchanged", async () => {
    await state().placeAdhkar(
      "own",
      { categories: ["morning"], lists: [], afterSalahPrayers: [] },
      1,
    );
    const version = state().version;
    await state().placeAdhkar(
      "own",
      { categories: ["morning"], lists: [], afterSalahPrayers: [] },
      1,
    );
    expect(state().version).toBe(version);
  });
});

describe("list reminders", () => {
  it("keeps a valid synced reminder time and drops a malformed one", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      a: { kind: "list", id: "a", title: "A", reminderTime: "06:45", createdAt: "2026-07-01" },
      b: { kind: "list", id: "b", title: "B", reminderTime: "25:00", createdAt: "2026-07-02" },
    });

    await state().load();

    expect(state().lists.map((list) => list.reminderTime)).toEqual(["06:45", undefined]);
  });

  it("re-arms the reminders when a list's reminder changes — and only then", async () => {
    await state().load();
    const list = await state().createList("Commute");
    expect(mockReschedule).not.toHaveBeenCalled();

    await state().editList(list.id, (draft) => ({ ...draft, reminderTime: "07:15" }));
    expect(mockReschedule).toHaveBeenCalledTimes(1);

    await state().editList(list.id, (draft) => ({ ...draft, items: [] }));
    expect(mockReschedule).toHaveBeenCalledTimes(1);

    await state().deleteList(list.id);
    expect(mockReschedule).toHaveBeenCalledTimes(2);
  });
});

describe("frozen adhkar days", () => {
  const DONE = { morning: { completed: 2, total: 2, started: true } };

  it("stores a day compactly, reloads it, and skips an unchanged write", async () => {
    await state().recordDay("2026-11-20", DONE);
    expect((await stored())["day:2026-11-20"]).toMatchObject({
      kind: "day",
      date: "2026-11-20",
      sets: { morning: [2, 2, 1] },
    });

    const first = (await stored())["day:2026-11-20"]?.updatedAt;
    jest.useFakeTimers({ now: Date.parse("2030-01-01T00:00:00.000Z"), doNotFake: ["nextTick"] });
    await state().recordDay("2026-11-20", { ...DONE });
    jest.useRealTimers();
    // Unchanged: not re-written (a re-write would carry a new `updatedAt`).
    expect((await stored())["day:2026-11-20"]?.updatedAt).toBe(first);

    // A fresh launch reads it back from disk.
    zikrListsStore.setState({ days: {}, isReady: false });
    await state().load();
    expect(state().days).toEqual({ "2026-11-20": DONE });
  });

  it("drops days past the retention window and malformed synced days", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      "day:2025-01-01": { kind: "day", date: "2025-01-01", sets: { morning: [1, 1, 1] } },
      "day:bad": { kind: "day", date: "yesterday", sets: {} },
      "day:2026-11-19": { kind: "day", date: "2026-11-19", sets: { morning: [3, 2, 1], x: "?" } },
    });
    await state().load();
    // Synced junk is clamped / dropped on the way in.
    expect(state().days["2026-11-19"]).toEqual({
      morning: { completed: 2, total: 2, started: true },
    });

    await state().recordDay("2026-11-20", DONE);

    expect(ADHKAR_DAY_RETENTION_DAYS).toBeGreaterThan(300);
    expect(Object.keys(state().days).sort()).toEqual(["2026-11-19", "2026-11-20"]);
    expect(Object.keys(await stored()).sort()).toEqual([
      "day:2026-11-19",
      "day:2026-11-20",
      // A malformed record is left alone on disk (never read).
      "day:bad",
    ]);
  });
});
