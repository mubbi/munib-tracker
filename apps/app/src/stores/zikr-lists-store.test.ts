import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  __resetZikrListsForTests,
  addListItems,
  adhkarSlots,
  EMPTY_PLACEMENT,
  getZikrListsSnapshot,
  toggleHiddenItem,
} from "@/lib/zikr-lists";
import { defined } from "@/test-support/assert";
import {
  buildCustomAdhkar,
  buildCustomZikrList,
  buildZikrListCustomization,
} from "@/test-support/fixtures/zikr";
import { resetZikrListsStores, restoreStoreActions, stubStoreAction } from "@/test-support/store";

import { customAdhkarStore } from "./custom-adhkar-store";
import {
  ADHKAR_DAY_RETENTION_DAYS,
  ensureZikrListsLoaded,
  useAdhkarDayResults,
  useCategoryCustomization,
  useCustomZikrList,
  useCustomZikrLists,
  useEnsureZikrListsLoaded,
  useZikrListsActions,
  useZikrListsRead,
  useZikrListsReady,
  useZikrListsVersion,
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

afterEach(() => jest.restoreAllMocks());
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
    await state().load();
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
    await state().load();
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

  it("loads the stored lists before a first edit, never building on an empty record", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      "category:morning": { kind: "category", categoryId: "morning", hidden: ["m1"] },
    });

    await state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m2"));

    expect(state().customizations.morning?.hidden).toEqual(["m1", "m2"]);
    expect((await stored())["category:morning"]).toMatchObject({ hidden: ["m1", "m2"] });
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

  it("keeps each zikr once in a synced list (the first entry wins)", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      zlist_dup: {
        kind: "list",
        id: "zlist_dup",
        items: [
          { ref: "zikr:m1", target: 3 },
          { ref: "custom:own", target: 1 },
          { ref: "zikr:m1", target: 9 },
        ],
      },
      "category:morning": {
        kind: "category",
        categoryId: "morning",
        extras: ["custom:own", "zikr:e1", "custom:own"],
      },
    });

    await state().load();

    expect(state().lists[0]?.items).toEqual([
      { ref: "zikr:m1", target: 3 },
      { ref: "custom:own", target: 1 },
    ]);
    expect(state().customizations.morning?.extras).toEqual(["custom:own", "zikr:e1"]);
  });

  it("does not restore a list twice", async () => {
    const list = await state().createList("Mine");
    await state().restoreList(list);
    expect(state().lists).toHaveLength(1);
  });
});

it("re-publishes when a personal zikr changes — and only then", async () => {
  const before = state().version;
  customAdhkarStore.setState({ items: [buildCustomAdhkar({ id: "own", title: "Edited" })] });

  expect(state().version).toBe(before + 1);
  expect(getZikrListsSnapshot().adhkar).toEqual([expect.objectContaining({ title: "Edited" })]);

  customAdhkarStore.setState({ isReady: !customAdhkarStore.getState().isReady });
  expect(state().version).toBe(before + 1);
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

  it("writes nothing when the placement is unchanged (after Salah too)", async () => {
    const place = () =>
      state().placeAdhkar(
        "own",
        { categories: ["morning", "after_prayer"], lists: [], afterSalahPrayers: ["fajr"] },
        1,
      );
    await place();
    // Read back from disk: the stored record's keys come in another order.
    await state().load();
    const version = state().version;
    const { customizations } = state();

    await place();

    expect(state().version).toBe(version);
    // Same records: no fresh `updatedAt` to win a sync merge over another device's edit.
    expect(state().customizations).toBe(customizations);
  });

  it("puts a deleted zikr back in every list exactly as it was (Undo)", async () => {
    const ownId = "after_prayer~custom:own";
    const list = await state().createList("Night", [
      { ref: "zikr:m1", target: 1 },
      { ref: "custom:own", target: 7 },
      { ref: "zikr:m2", target: 1 },
    ]);
    await state().editCategory("after_prayer", (draft) => ({
      ...draft,
      extras: ["zikr:e1", "custom:own"],
      targets: { [ownId]: 11 },
      order: [ownId, "a1"],
      afterSalah: { [ownId]: { prayers: ["isha"], prayerTargets: { isha: 3 } } },
    }));
    const before = { customizations: state().customizations, lists: state().lists };
    const slots = adhkarSlots("own", before);

    await state().placeAdhkar("own", EMPTY_PLACEMENT, 1);
    expect(state().customizations.after_prayer?.extras).toEqual(["zikr:e1"]);
    await state().restoreAdhkarSlots(slots);

    const { updatedAt: _a, ...restored } = state().customizations.after_prayer ?? {};
    const { updatedAt: _b, ...original } = before.customizations.after_prayer ?? {};
    expect(restored).toEqual(original);
    expect(state().lists.find((l) => l.id === list.id)?.items).toEqual(before.lists[0]?.items);
    // Only once: a second Undo changes nothing.
    const version = state().version;
    await state().restoreAdhkarSlots(slots);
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

    // An empty list has no reminder: its first zikr arms it, a second one doesn't.
    await state().editList(list.id, (draft) =>
      addListItems(draft, [{ ref: "zikr:m1", target: 1 }]),
    );
    expect(mockReschedule).toHaveBeenCalledTimes(2);
    await state().editList(list.id, (draft) =>
      addListItems(draft, [{ ref: "zikr:m2", target: 1 }]),
    );
    expect(mockReschedule).toHaveBeenCalledTimes(2);

    await state().deleteList(list.id);
    expect(mockReschedule).toHaveBeenCalledTimes(3);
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

describe("synced records from other builds", () => {
  it("drops malformed set results of a day and keeps the well-formed ones", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      "day:2026-11-18": { kind: "day", date: "2026-11-18", sets: null },
      "day:2026-11-19": {
        kind: "day",
        date: "2026-11-19",
        sets: {
          morning: [1, 3, 0],
          evening: [1.5, 3, 1],
          before_sleep: [-1, 3, 1],
          after_prayer: [1, 2],
        },
      },
    });

    await state().load();

    expect(state().days).toEqual({
      "2026-11-19": { morning: { completed: 1, total: 3, started: false } },
    });
  });

  it("keeps a category's order, defaults a list item's target and stamps a missing date", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      "category:morning": {
        kind: "category",
        categoryId: "morning",
        order: ["m2", "m1"],
        afterSalah: { "morning~zikr:x": null, "morning~zikr:y": 5, "morning~zikr:z": {} },
      },
      zlist_t: { kind: "list", id: "zlist_t", items: [{ ref: "zikr:m1" }] },
    });

    await state().load();

    const morning = state().customizations.morning;
    expect(morning?.order).toEqual(["m2", "m1"]);
    expect(morning).not.toHaveProperty("afterSalah");
    expect(morning?.updatedAt).toEqual(expect.any(String));
    expect(state().lists[0]).toMatchObject({ title: "", items: [{ ref: "zikr:m1", target: 1 }] });
  });
});

describe("edits next to other lists", () => {
  it("edits one list and leaves the others as they were", async () => {
    const first = await state().createList("First");
    const second = await state().createList("Second");

    await state().editList(second.id, (draft) => ({ ...draft, title: "Renamed" }));

    expect(state().lists).toEqual([first, expect.objectContaining({ title: "Renamed" })]);
  });

  it("restores a zikr into a list that was reset meanwhile, and leaves other lists alone", async () => {
    const other = await state().createList("Other", [{ ref: "zikr:m1", target: 1 }]);
    const list = await state().createList("Night", [{ ref: "custom:own", target: 3 }]);
    await state().placeAdhkar(
      "own",
      { categories: ["morning"], lists: [list.id], afterSalahPrayers: [] },
      3,
    );
    const slots = adhkarSlots("own", state());

    await state().placeAdhkar("own", EMPTY_PLACEMENT, 1);
    await state().resetCategory("morning");
    await state().restoreAdhkarSlots(slots);

    expect(state().customizations.morning?.extras).toEqual(["custom:own"]);
    expect(state().lists.find((l) => l.id === list.id)?.items).toEqual([
      { ref: "custom:own", target: 3 },
    ]);
    expect(state().lists.find((l) => l.id === other.id)).toEqual(other);
  });

  it("ignores a day that is not a date", async () => {
    await state().load();
    const version = state().version;

    await state().recordDay("yesterday", { morning: { completed: 1, total: 1, started: true } });

    expect(state().days).toEqual({});
    expect(await stored()).toEqual({});
    expect(state().version).toBe(version);
  });

  it("swallows a failed re-read after a failed write", async () => {
    await state().load();
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));
    const reload = stubStoreAction(zikrListsStore, "load", () =>
      Promise.reject(new Error("disk gone")),
    );
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);

    await expect(
      state().editCategory("morning", (draft) => toggleHiddenItem(draft, "m1")),
    ).rejects.toThrow("disk full");
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(unhandled).not.toHaveBeenCalled();
    // The next edit still saves.
    restoreStoreActions();
    await state().editCategory("evening", (draft) => toggleHiddenItem(draft, "e1"));
    expect((await stored())["category:evening"]).toMatchObject({ hidden: ["e1"] });
  });
});

describe("hooks", () => {
  it("loads the lists on mount and reads them reactively", async () => {
    await writeJSON(DB_KEYS.zikrLists, {
      zlist_a: { kind: "list", id: "zlist_a", title: "A", createdAt: "2026-07-01" },
      "category:morning": { kind: "category", categoryId: "morning", hidden: ["m1"] },
      "day:2026-11-19": { kind: "day", date: "2026-11-19", sets: { morning: [1, 1, 1] } },
    });
    const { result } = await renderHook(() => {
      useEnsureZikrListsLoaded();
      return {
        ready: useZikrListsReady(),
        version: useZikrListsVersion(),
        read: useZikrListsRead("extra", 1, true),
        lists: useCustomZikrLists(),
        list: useCustomZikrList("zlist_a"),
        noList: useCustomZikrList(undefined),
        missing: useCustomZikrList("zlist_gone"),
        morning: useCategoryCustomization("morning"),
        days: useAdhkarDayResults(),
      };
    });

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.version).toBeGreaterThan(0);
    expect(result.current.read(() => "value")).toBe("value");
    expect(result.current.lists.map((list) => list.id)).toEqual(["zlist_a"]);
    expect(result.current.list?.title).toBe("A");
    expect(result.current.noList).toBeUndefined();
    expect(result.current.missing).toBeUndefined();
    expect(result.current.morning?.hidden).toEqual(["m1"]);
    expect(result.current.days["2026-11-19"]?.morning?.completed).toBe(1);
  });

  it("routes every action to the store", async () => {
    await state().load();
    const { result } = await renderHook(() => ({
      actions: useZikrListsActions(),
      lists: useCustomZikrLists(),
      morning: useCategoryCustomization("morning"),
    }));
    const { actions } = result.current;

    await act(async () => {
      await actions.editCategory("morning", (draft) => toggleHiddenItem(draft, "m1"));
    });
    expect(result.current.morning?.hidden).toEqual(["m1"]);
    await act(async () => actions.resetCategory("morning"));
    expect(result.current.morning).toBeUndefined();

    let listId = "";
    await act(async () => {
      listId = (await actions.createList("Mine", [{ ref: "zikr:m1", target: 1 }])).id;
      await actions.editList(listId, (draft) => ({ ...draft, title: "Ours" }));
    });
    expect(result.current.lists.map((list) => list.title)).toEqual(["Ours"]);

    await act(async () => {
      await actions.placeAdhkar("own", { ...EMPTY_PLACEMENT, lists: [listId] }, 2);
    });
    const slots = adhkarSlots("own", state());
    await act(async () => {
      await actions.placeAdhkar("own", EMPTY_PLACEMENT, 1);
      await actions.restoreAdhkarSlots(slots);
    });
    expect(result.current.lists[0]?.items.map((item) => item.ref)).toEqual([
      "zikr:m1",
      "custom:own",
    ]);

    let deleted: Awaited<ReturnType<typeof actions.deleteList>>;
    await act(async () => {
      deleted = await actions.deleteList(listId);
    });
    expect(result.current.lists).toEqual([]);
    await act(async () => actions.restoreList(defined(deleted, "the deleted list")));
    expect(result.current.lists.map((list) => list.id)).toEqual([listId]);
  });
});
