import AsyncStorage from "@react-native-async-storage/async-storage";
import { act } from "@testing-library/react-native";

import {
  useCategoryListEditing,
  useCustomListEditing,
} from "@/components/zikr/use-zikr-list-editing";
import i18n from "@/i18n";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests, zikrCategoryEntries } from "@/lib/zikr";
import type { CustomZikrListItem } from "@/lib/zikr-lists";
import { customAdhkarStore } from "@/stores/custom-adhkar-store";
import { useCustomZikrList, useZikrListsRead, zikrListsStore } from "@/stores/zikr-lists-store";
import { defined } from "@/test-support/assert";
import { buildCustomAdhkar, buildZikrItem } from "@/test-support/fixtures/zikr";
import { mockToast, pressToastAction, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderHookWithTheme } from "@/test-support/render";
import { resetZikrListsStores, stubStoreAction } from "@/test-support/store";

jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const t = i18n.t.bind(i18n);

const FAJR_ONLY = buildZikrItem({
  id: "a-fajr",
  categoryId: "after_prayer",
  title: "After Fajr only",
  targetCount: 10,
  prayers: ["fajr"],
  prayerTargets: { fajr: 10 },
});
const MORNING = buildZikrItem({ id: "m-1", title: "Morning glory", targetCount: 3 });
const MORNING_2 = buildZikrItem({ id: "m-2", title: "Morning light", targetCount: 7 });
const EVENING = buildZikrItem({
  id: "e-1",
  categoryId: "evening",
  title: "Evening refuge",
  targetCount: 4,
});

function useAfterSalahEditing() {
  return useCategoryListEditing("after_prayer", useZikrListsRead());
}

function useMorningEditing() {
  return useCategoryListEditing("morning", useZikrListsRead());
}

function useListEditing(listId: string | undefined) {
  return useCustomListEditing(useCustomZikrList(listId), useZikrListsRead());
}

const idsOf = (entries: Array<{ id: string }>) => entries.map((entry) => entry.id);

/** Makes the next personal-adhkar save fail (the "duplicate as my own" copy). */
const failNextAdhkarSave = () =>
  stubStoreAction(customAdhkarStore, "create").mockRejectedValueOnce(new Error("disk full"));

afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

beforeEach(async () => {
  __setZikrItemsForTests([FAJR_ONLY, MORNING, MORNING_2, EVENING]);
  resetToastMock();
  await resetZikrListsStores();
  customAdhkarStore.setState({ items: [], isReady: true });
  await act(async () => zikrListsStore.getState().load());
});

afterEach(() => jest.restoreAllMocks());

describe("useCategoryListEditing — duplicate as my own", () => {
  it("keeps an after-Salah copy on the same Salah as the original", async () => {
    const { result } = await renderHookWithTheme(useAfterSalahEditing);
    const original = defined(result.current.entries[0], "the built-in entry");

    await act(async () => {
      await result.current.duplicate(original.id);
    });

    const copy = defined(
      zikrCategoryEntries("after_prayer").find((entry) => !entry.native),
      "the personal copy",
    );
    expect(copy.item.title).toBe("After Fajr only");
    expect(copy.item.prayers).toEqual(["fajr"]);
    expect(copy.item.prayerTargets).toEqual({ fajr: 10 });
    expect(mockToast.success).toHaveBeenCalledWith(
      t("zikrLists.duplicatedToast", { title: "After Fajr only" }),
    );
    // The built-in is hidden, not deleted, and the copy sits right after it.
    expect(result.current.entries.map((entry) => [entry.id === original.id, entry.hidden])).toEqual(
      [
        [true, true],
        [false, false],
      ],
    );
  });

  it("replaces an added built-in zikr with the copy in its place", async () => {
    await act(async () =>
      zikrListsStore.getState().editCategory("morning", (draft) => ({
        ...draft,
        extras: ["zikr:e-1"],
      })),
    );
    const { result } = await renderHookWithTheme(useMorningEditing);
    const added = "morning~zikr:e-1";
    expect(idsOf(result.current.entries)).toEqual(["m-1", "m-2", added]);

    await act(async () => {
      await result.current.duplicate(added);
    });

    const ids = idsOf(result.current.entries);
    expect(ids).toHaveLength(3);
    expect(ids.slice(0, 2)).toEqual(["m-1", "m-2"]);
    expect(ids[2]).toMatch(/^morning~custom:/);
    expect(result.current.entries[2]?.title).toBe("Evening refuge");
    expect(result.current.entries[2]?.tag).toBe(t("zikrLists.tagMine"));
  });

  it("says the copy failed and leaves the list as it was", async () => {
    failNextAdhkarSave();
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => {
      await result.current.duplicate("m-1");
    });

    expect(mockToast.error).toHaveBeenCalledWith(t("customAdhkar.saveFailed"));
    expect(idsOf(result.current.entries)).toEqual(["m-1", "m-2"]);
    expect(zikrListsStore.getState().customizations.morning).toBeUndefined();
  });

  it("does nothing for an id that is not in the list", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => {
      await result.current.duplicate("gone");
    });

    expect(customAdhkarStore.getState().items).toEqual([]);
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it("settles even when the list edit after the copy cannot be saved", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);
    // The adhkar copy saves; the list edit that follows does not.
    stubStoreAction(zikrListsStore, "editCategory").mockRejectedValueOnce(new Error("disk full"));

    await act(async () => {
      await result.current.duplicate("m-1");
    });

    expect(mockToast.error).toHaveBeenCalledWith(t("common.saveFailed"));
    expect(customAdhkarStore.getState().items).toHaveLength(1);
  });
});

describe("useCategoryListEditing — entries and edits", () => {
  beforeEach(async () => {
    customAdhkarStore.setState({ items: [buildCustomAdhkar({ id: "own", title: "My own" })] });
    await act(async () =>
      zikrListsStore.getState().editCategory("morning", (draft) => ({
        ...draft,
        extras: ["zikr:e-1", "custom:own"],
      })),
    );
  });

  it("tags added and personal entries, and only offers a copy of built-in text", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    expect(
      result.current.entries.map(({ id, tag, native, canDuplicate, target }) => ({
        id,
        tag,
        native,
        canDuplicate,
        target,
      })),
    ).toEqual([
      { id: "m-1", tag: undefined, native: true, canDuplicate: true, target: 3 },
      { id: "m-2", tag: undefined, native: true, canDuplicate: true, target: 7 },
      {
        id: "morning~zikr:e-1",
        tag: t("zikrLists.tagAdded"),
        native: false,
        canDuplicate: true,
        target: 4,
      },
      {
        id: "morning~custom:own",
        tag: t("zikrLists.tagMine"),
        native: false,
        canDuplicate: false,
        target: 1,
      },
    ]);
    expect(result.current.presentRefs).toEqual(
      new Set(["zikr:m-1", "zikr:m-2", "zikr:e-1", "custom:own"]),
    );
  });

  it("moves an entry one place down", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.move("m-1", 1));

    expect(idsOf(result.current.entries).slice(0, 2)).toEqual(["m-2", "m-1"]);
  });

  it("sets a target, and ignores an id that is not in the list", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.setTarget("m-2", 21));
    await act(async () => result.current.setTarget("gone", 5));

    expect(result.current.entries.find((entry) => entry.id === "m-2")?.target).toBe(21);
    expect(zikrListsStore.getState().customizations.morning?.targets).toEqual({ "m-2": 21 });
  });

  it("hides a built-in entry and shows it again", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.toggleHidden("m-1"));
    expect(result.current.entries[0]?.hidden).toBe(true);
    await act(async () => result.current.toggleHidden("m-1"));
    expect(result.current.entries[0]?.hidden).toBe(false);
  });

  it("adds new refs and skips this list's own built-ins", async () => {
    await act(async () =>
      zikrListsStore.getState().editCategory("morning", (draft) => ({ ...draft, extras: [] })),
    );
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.add(["zikr:m-1", "zikr:e-1"]));

    expect(idsOf(result.current.entries)).toEqual(["m-1", "m-2", "morning~zikr:e-1"]);
  });

  it("removing a built-in does nothing and its Undo changes nothing", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.remove("m-1"));
    expect(mockToast.show).toHaveBeenLastCalledWith(
      t("zikrLists.removedToast", { title: "Morning glory" }),
      expect.anything(),
    );
    await act(async () => pressToastAction());

    expect(idsOf(result.current.entries)).toHaveLength(4);
  });

  it("names nothing in the toast when the removed id is unknown", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.remove("gone"));

    expect(mockToast.show).toHaveBeenLastCalledWith(
      t("zikrLists.removedToast", { title: "" }),
      expect.anything(),
    );
  });

  it("resets the list to its built-in form", async () => {
    const { result } = await renderHookWithTheme(useMorningEditing);

    await act(async () => result.current.reset());

    expect(idsOf(result.current.entries)).toEqual(["m-1", "m-2"]);
  });
});

describe("useCategoryListEditing — remove and undo", () => {
  const ownId = "after_prayer~custom:own";

  beforeEach(async () => {
    customAdhkarStore.setState({ items: [buildCustomAdhkar({ id: "own", title: "My own" })] });
    await act(async () =>
      zikrListsStore.getState().editCategory("after_prayer", (draft) => ({
        ...draft,
        extras: ["custom:own"],
        targets: { [ownId]: 5 },
        order: [ownId, "a-fajr"],
        afterSalah: { [ownId]: { prayers: ["maghrib"] } },
      })),
    );
  });

  it("puts an added zikr back first in the list, on its Salah, with its count", async () => {
    const { result } = await renderHookWithTheme(useAfterSalahEditing);
    const before = zikrListsStore.getState().customizations.after_prayer;

    await act(async () => result.current.remove(ownId));
    expect(result.current.entries.map((entry) => entry.id)).toEqual(["a-fajr"]);
    await act(async () => pressToastAction());

    expect(result.current.entries.map((entry) => [entry.id, entry.target])).toEqual([
      [ownId, 5],
      ["a-fajr", 10],
    ]);
    expect(zikrListsStore.getState().customizations.after_prayer).toEqual({
      ...before,
      updatedAt: expect.any(String),
    });
  });

  it("says so when an edit could not be saved (and keeps the stored list)", async () => {
    const { result } = await renderHookWithTheme(useAfterSalahEditing);
    jest.spyOn(AsyncStorage, "setItem").mockRejectedValueOnce(new Error("disk full"));

    await act(async () => result.current.toggleHidden("a-fajr"));

    expect(mockToast.error).toHaveBeenCalledWith(t("common.saveFailed"));
    expect(zikrListsStore.getState().customizations.after_prayer?.hidden).toEqual([]);
  });
});

describe("useCustomListEditing", () => {
  const ITEMS: CustomZikrListItem[] = [
    { ref: "zikr:m-1", target: 3 },
    { ref: "custom:own", target: 2 },
    { ref: "zikr:e-1", target: 9 },
  ];
  let listId: string;

  beforeEach(async () => {
    customAdhkarStore.setState({ items: [buildCustomAdhkar({ id: "own", title: "My own" })] });
    await act(async () => {
      listId = (await zikrListsStore.getState().createList("Daily", ITEMS)).id;
    });
  });

  const renderList = () => renderHookWithTheme(() => useListEditing(listId));
  const storedItems = () =>
    zikrListsStore.getState().lists.find((list) => list.id === listId)?.items;

  it("lists every entry as added, with its target, and offers a copy of built-in text only", async () => {
    const { result } = await renderList();

    expect(
      result.current.entries.map(({ title, tag, target, canDuplicate }) => ({
        title,
        tag,
        target,
        canDuplicate,
      })),
    ).toEqual([
      { title: "Morning glory", tag: t("zikrLists.tagAdded"), target: 3, canDuplicate: true },
      { title: "My own", tag: t("zikrLists.tagMine"), target: 2, canDuplicate: false },
      { title: "Evening refuge", tag: t("zikrLists.tagAdded"), target: 9, canDuplicate: true },
    ]);
    expect(result.current.presentRefs).toEqual(new Set(ITEMS.map((item) => item.ref)));
  });

  it("is empty and saves nothing without a list", async () => {
    const { result } = await renderHookWithTheme(() => useListEditing(undefined));
    const before = zikrListsStore.getState().lists;

    expect(result.current.entries).toEqual([]);
    expect(result.current.presentRefs.size).toBe(0);
    await act(async () => result.current.add(["zikr:m-2"]));
    await act(async () => result.current.move("m-1", 1));

    expect(zikrListsStore.getState().lists).toBe(before);
  });

  it("moves and re-targets an entry", async () => {
    const { result } = await renderList();
    const first = defined(result.current.entries[0], "first entry").id;

    await act(async () => result.current.move(first, 1));
    await act(async () => result.current.setTarget(first, 33));

    expect(storedItems()).toEqual([
      { ref: "custom:own", target: 2 },
      { ref: "zikr:m-1", target: 33 },
      { ref: "zikr:e-1", target: 9 },
    ]);
  });

  it("adds refs at their zikr's own target (1 for one that no longer exists)", async () => {
    const { result } = await renderList();

    await act(async () => result.current.add(["zikr:m-2", "zikr:gone", "zikr:m-1"]));

    expect(storedItems()?.slice(3)).toEqual([
      { ref: "zikr:m-2", target: 7 },
      { ref: "zikr:gone", target: 1 },
    ]);
  });

  it("removes an entry and Undo puts it back in its place with its target", async () => {
    const { result } = await renderList();
    const middle = defined(result.current.entries[1], "middle entry").id;

    await act(async () => result.current.remove(middle));
    expect(mockToast.show).toHaveBeenLastCalledWith(
      t("zikrLists.removedToast", { title: "My own" }),
      expect.anything(),
    );
    expect(storedItems()?.map((item) => item.ref)).toEqual(["zikr:m-1", "zikr:e-1"]);
    await act(async () => pressToastAction());

    expect(storedItems()).toEqual(ITEMS);
  });

  it("removing an unknown id changes nothing, nor does its Undo", async () => {
    const { result } = await renderList();

    await act(async () => result.current.remove("gone"));
    expect(mockToast.show).toHaveBeenLastCalledWith(
      t("zikrLists.removedToast", { title: "" }),
      expect.anything(),
    );
    await act(async () => pressToastAction());

    expect(storedItems()).toEqual(ITEMS);
  });

  it("swaps a built-in entry for a personal copy in the same place", async () => {
    const { result } = await renderList();
    const evening = defined(result.current.entries[2], "evening entry").id;

    await act(async () => {
      await result.current.duplicate(evening);
    });

    const copy = defined(
      customAdhkarStore.getState().items.find((item) => item.title === "Evening refuge"),
      "the copy",
    );
    expect(storedItems()).toEqual([ITEMS[0], ITEMS[1], { ref: `custom:${copy.id}`, target: 9 }]);
  });

  it("keeps the list when the copy fails, and ignores an unknown id", async () => {
    const { result } = await renderList();
    failNextAdhkarSave();

    await act(async () => {
      await result.current.duplicate(defined(result.current.entries[0], "first").id);
      await result.current.duplicate("gone");
    });

    expect(mockToast.error).toHaveBeenCalledWith(t("customAdhkar.saveFailed"));
    expect(storedItems()).toEqual(ITEMS);
  });
});
