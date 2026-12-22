import { customListScope, sessionItems } from "@/lib/adhkar-session";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import {
  __setZikrItemsForTests,
  customZikrListItems,
  getZikrById,
  previewZikrRef,
  zikrByCategory,
  zikrCategoryEntries,
} from "@/lib/zikr";
import { customListProgress } from "@/lib/zikr-list-progress";
import {
  __resetZikrListsForTests,
  addCategoryExtras,
  addListItems,
  adhkarAsZikrItem,
  adhkarPlacement,
  adhkarSlots,
  categoryItemSlot,
  clampTarget,
  contentZikrId,
  customRef,
  EMPTY_PLACEMENT,
  getZikrListsSnapshot,
  getZikrListsVersion,
  isCategoryCustomized,
  isCustomListScope,
  isRefLive,
  isReminderTime,
  isZikrListRef,
  listItemSlot,
  liveListItemCount,
  MAX_ZIKR_TARGET,
  moveListItem,
  parseScopedZikrId,
  parseZikrListRef,
  placeInCategory,
  placeInList,
  refForItemId,
  removeCategoryExtra,
  removeListItem,
  reorderItems,
  resolveCategoryEntries,
  resolveRefItem,
  restoreCategoryItem,
  restoreListItem,
  salahFields,
  scopedZikrId,
  setItemTarget,
  setListItemTarget,
  setZikrListsSnapshot,
  toggleHiddenItem,
  withSalahFields,
  type ZikrListsSnapshot,
  zikrRef,
} from "@/lib/zikr-lists";
import { defined } from "@/test-support/assert";
import {
  buildCustomAdhkar,
  buildCustomZikrList,
  buildZikrItem,
  buildZikrListCustomization,
} from "@/test-support/fixtures/zikr";

const M1 = buildZikrItem({ id: "m1", title: "Morning one", targetCount: 3 });
const M2 = buildZikrItem({ id: "m2", title: "Morning two", targetCount: 1 });
const M3 = buildZikrItem({ id: "m3", title: "Morning three", targetCount: 7 });
const E1 = buildZikrItem({
  id: "e1",
  categoryId: "evening",
  title: "Evening one",
  targetCount: 10,
});
const A1 = buildZikrItem({
  id: "a1",
  categoryId: "after_prayer",
  title: "After Salah one",
  targetCount: 33,
  prayers: ["fajr"],
  prayerTargets: { fajr: 10 },
  optional: true,
});
const MINE = buildCustomAdhkar({
  id: "own",
  title: "My own",
  arabic: "سبحان الله",
  targetCount: 4,
});

function seedLists(snapshot: Partial<ZikrListsSnapshot>) {
  setZikrListsSnapshot({ customizations: {}, lists: [], adhkar: [MINE], ...snapshot });
}

beforeEach(() => {
  __setZikrItemsForTests([M1, M2, M3, E1, A1]);
  __resetZikrListsForTests();
});

afterAll(() => {
  __setZikrItemsForTests(loadZikrItemsSyncForTests());
  __resetZikrListsForTests();
});

const ids = (items: Array<{ id: string }>) => items.map((item) => item.id);

describe("list item ids", () => {
  it("scopes a ref to its list and parses it back", () => {
    const id = scopedZikrId("morning", zikrRef("e1"));
    expect(id).toBe("morning~zikr:e1");
    expect(parseScopedZikrId(id)).toEqual({
      scope: "morning",
      ref: "zikr:e1",
      kind: "zikr",
      refId: "e1",
    });
  });

  it.each([
    ["morning~zikr:e1", "e1"],
    ["zlist_1~custom:own", "zlist_1~custom:own"],
    ["m1", "m1"],
  ])("maps %s to its content id %s", (id, expected) => {
    expect(contentZikrId(id)).toBe(expected);
  });

  it.each(["", "x", "zikr:", "other:1", ":1"])("rejects the malformed ref %j", (ref) => {
    expect(parseZikrListRef(ref)).toBeUndefined();
  });

  it("treats only non-category scopes as custom lists", () => {
    expect(isCustomListScope("morning")).toBe(false);
    expect(isCustomListScope("zlist_1")).toBe(true);
  });

  it("maps native and scoped item ids to their refs", () => {
    expect(refForItemId("m1")).toBe("zikr:m1");
    expect(refForItemId("morning~custom:own")).toBe("custom:own");
  });

  it.each([
    [0, 1],
    [2.9, 2],
    [Number.NaN, 1],
    [MAX_ZIKR_TARGET + 5, MAX_ZIKR_TARGET],
  ])("clamps a target of %p to %p", (value, expected) => {
    expect(clampTarget(value)).toBe(expected);
  });
});

describe("built-in list edits", () => {
  const base = buildZikrListCustomization();

  it("toggles an item's hidden flag", () => {
    const hidden = toggleHiddenItem(base, "m1");
    expect(hidden.hidden).toEqual(["m1"]);
    expect(toggleHiddenItem(hidden, "m1").hidden).toEqual([]);
  });

  it("stores a target override and clears it when it matches the default", () => {
    const set = setItemTarget(base, "m1", 11, 3);
    expect(set.targets).toEqual({ m1: 11 });
    expect(setItemTarget(set, "m1", 3, 3).targets).toEqual({});
  });

  it("moves an item one step and ignores a move past either end", () => {
    expect(reorderItems(base, ["m1", "m2", "m3"], "m3", -1).order).toEqual(["m1", "m3", "m2"]);
    expect(reorderItems(base, ["m1", "m2"], "m1", -1).order).toEqual(["m1", "m2"]);
  });

  it("adds extras once and never re-adds an item of the list itself", () => {
    const next = addCategoryExtras(
      base,
      [zikrRef("e1"), zikrRef("m1"), zikrRef("e1"), customRef("own")],
      new Set(["m1", "m2"]),
    );
    expect(next.extras).toEqual(["zikr:e1", "custom:own"]);
  });

  it("removes an extra together with its target and order entries", () => {
    const id = "morning~zikr:e1";
    const withExtra = buildZikrListCustomization({
      extras: ["zikr:e1"],
      targets: { [id]: 5, m1: 2 },
      order: [id, "m1"],
    });
    expect(removeCategoryExtra(withExtra, id)).toMatchObject({
      extras: [],
      targets: { m1: 2 },
      order: ["m1"],
    });
    expect(removeCategoryExtra(withExtra, "m1")).toBe(withExtra);
  });

  it("reports whether a list differs from its default", () => {
    expect(isCategoryCustomized(undefined)).toBe(false);
    expect(isCategoryCustomized(base)).toBe(false);
    expect(isCategoryCustomized(buildZikrListCustomization({ targets: { m1: 2 } }))).toBe(true);
  });
});

describe("custom list edits", () => {
  const list = buildCustomZikrList({
    items: [
      { ref: "zikr:m1", target: 3 },
      { ref: "custom:own", target: 1 },
    ],
  });

  it("adds new items once with clamped targets", () => {
    const next = addListItems(list, [
      { ref: "zikr:m1", target: 9 },
      { ref: "zikr:e1", target: 0 },
      { ref: "zikr:e1", target: 4 },
    ]);
    expect(next.items).toEqual([...list.items, { ref: "zikr:e1", target: 1 }]);
  });

  it("moves, retargets and removes an item", () => {
    expect(moveListItem(list, "custom:own", -1).items.map((item) => item.ref)).toEqual([
      "custom:own",
      "zikr:m1",
    ]);
    expect(setListItemTarget(list, "zikr:m1", 100).items[0]).toEqual({
      ref: "zikr:m1",
      target: 100,
    });
    expect(removeListItem(list, "zikr:m1").items).toEqual([{ ref: "custom:own", target: 1 }]);
  });
});

describe("built-in lists as the user arranged them", () => {
  const extraId = "morning~zikr:e1";
  const ownId = "morning~custom:own";

  beforeEach(() =>
    seedLists({
      customizations: {
        morning: buildZikrListCustomization({
          hidden: ["m2"],
          // A reorder always saves every id (see reorderItems).
          order: [ownId, "m3", "m1", "m2", extraId, "morning~zikr:a1"],
          targets: { m1: 100, [extraId]: 2 },
          extras: ["zikr:e1", "custom:own", "custom:deleted", "zikr:a1"],
        }),
      },
    }),
  );

  it("returns the sourced list untouched when the user changed nothing", () => {
    __resetZikrListsForTests();
    expect(zikrByCategory("morning")).toEqual([M1, M2, M3]);
  });

  it("drops hidden items, applies the order and appends extras under scoped ids", () => {
    expect(ids(zikrByCategory("morning"))).toEqual([ownId, "m3", "m1", extraId, "morning~zikr:a1"]);
  });

  it("applies target overrides and personal adhkar targets", () => {
    const byId = new Map(zikrByCategory("morning").map((item) => [item.id, item]));
    expect(byId.get("m1")?.targetCount).toBe(100);
    expect(byId.get(extraId)).toMatchObject({ categoryId: "morning", targetCount: 2 });
    expect(byId.get(ownId)).toMatchObject({
      title: "My own",
      arabic: "سبحان الله",
      targetCount: 4,
    });
  });

  it("strips after-salah-only fields from an item added to another list", () => {
    const added = zikrByCategory("morning").find((item) => item.id === "morning~zikr:a1");
    expect(added).toMatchObject({ targetCount: 33 });
    expect(added).not.toHaveProperty("prayers");
    expect(added).not.toHaveProperty("prayerTargets");
    expect(added).not.toHaveProperty("optional");
  });

  it("lists hidden items for the editor, with their default targets", () => {
    const entries = zikrCategoryEntries("morning");
    expect(entries.find((entry) => entry.item.id === "m2")).toMatchObject({
      hidden: true,
      native: true,
    });
    expect(entries.find((entry) => entry.item.id === "m1")).toMatchObject({ defaultTarget: 3 });
    expect(entries.find((entry) => entry.item.id === extraId)).toMatchObject({ native: false });
  });

  it("resolves native and scoped ids with the user's target", () => {
    expect(getZikrById("m1")?.targetCount).toBe(100);
    expect(getZikrById("m3")).toBe(M3);
    expect(getZikrById(extraId)).toMatchObject({ title: "Evening one", targetCount: 2 });
  });

  it("reads a hidden built-in by id as sourced, like its list does", () => {
    seedLists({
      customizations: {
        morning: buildZikrListCustomization({ hidden: ["m1"], targets: { m1: 100 } }),
      },
    });
    expect(getZikrById("m1")).toBe(M1);
  });

  it("still resolves a scoped id after it left its list (history rows)", () => {
    expect(getZikrById("evening~zikr:m1")).toMatchObject({ title: "Morning one" });
  });

  it("leaves other lists alone", () => {
    expect(zikrByCategory("evening")).toEqual([E1]);
  });

  it("keeps a zikr the dataset gained after a reorder in its sourced place", () => {
    // m2 is "new": the saved order predates it. It follows m1, as in the source.
    seedLists({
      customizations: {
        morning: buildZikrListCustomization({ order: ["m3", "m1"] }),
      },
    });
    expect(ids(zikrByCategory("morning"))).toEqual(["m3", "m1", "m2"]);
    seedLists({
      customizations: { morning: buildZikrListCustomization({ order: ["m3", "m2"] }) },
    });
    // m1 opened the list by default, so it still does.
    expect(ids(zikrByCategory("morning"))).toEqual(["m1", "m3", "m2"]);
  });

  it("doesn't count a deleted personal zikr as a change", () => {
    expect(isCategoryCustomized(buildZikrListCustomization({ extras: ["custom:deleted"] }))).toBe(
      false,
    );
    expect(isCategoryCustomized(buildZikrListCustomization({ extras: ["custom:own"] }))).toBe(true);
  });
});

describe("after-salah fields of added items", () => {
  const ownId = scopedZikrId("after_prayer", customRef("own"));

  it("puts an added zikr after the salah the user picked (with per-salah targets)", () => {
    seedLists({
      customizations: {
        after_prayer: buildZikrListCustomization({
          categoryId: "after_prayer",
          extras: ["custom:own"],
          afterSalah: { [ownId]: { prayers: ["witr"], prayerTargets: { witr: 3 } } },
        }),
      },
    });
    expect(zikrByCategory("after_prayer").find((item) => item.id === ownId)).toMatchObject({
      prayers: ["witr"],
      prayerTargets: { witr: 3 },
    });
  });

  it("ignores salah fields outside the after-salah list", () => {
    const id = scopedZikrId("morning", customRef("own"));
    seedLists({
      customizations: {
        morning: buildZikrListCustomization({
          extras: ["custom:own"],
          afterSalah: { [id]: { prayers: ["fajr"] } },
        }),
      },
    });
    expect(zikrByCategory("morning").find((item) => item.id === id)).not.toHaveProperty("prayers");
  });

  it("sets, keeps only meaningful and clears an item's salah fields", () => {
    const base = buildZikrListCustomization({ categoryId: "after_prayer" });
    const set = withSalahFields(base, ownId, {
      prayers: ["fajr"],
      prayerTargets: {},
      optional: false,
    });
    expect(set.afterSalah).toEqual({ [ownId]: { prayers: ["fajr"] } });
    expect(withSalahFields(set, ownId, { prayers: [] })).not.toHaveProperty("afterSalah");
    expect(salahFields({ optional: true, optionalPrayers: [] })).toEqual({ optional: true });
  });

  it("drops an item's salah fields when it is removed from the list", () => {
    const placed = placeInCategory(
      buildZikrListCustomization({ categoryId: "after_prayer" }),
      "own",
      true,
      ["maghrib"],
    );
    expect(placed.afterSalah?.[ownId]).toEqual({ prayers: ["maghrib"] });
    expect(removeCategoryExtra(placed, ownId)).not.toHaveProperty("afterSalah");
  });
});

describe("one personal zikr in many lists", () => {
  const LIST = buildCustomZikrList({ id: "zlist_a", items: [{ ref: "zikr:m1", target: 1 }] });
  const OTHER = buildCustomZikrList({ id: "zlist_b", items: [{ ref: "custom:own", target: 2 }] });

  it("reads every list a personal zikr is in, and after which salah", () => {
    const afterId = scopedZikrId("after_prayer", customRef("own"));
    seedLists({
      customizations: {
        morning: buildZikrListCustomization({ extras: ["custom:own"] }),
        evening: buildZikrListCustomization({ categoryId: "evening", extras: ["zikr:m1"] }),
        after_prayer: buildZikrListCustomization({
          categoryId: "after_prayer",
          extras: ["custom:own"],
          afterSalah: { [afterId]: { prayers: ["fajr", "isha"] } },
        }),
      },
      lists: [LIST, OTHER],
    });
    expect(adhkarPlacement("own")).toEqual({
      categories: ["morning", "after_prayer"],
      lists: ["zlist_b"],
      afterSalahPrayers: ["fajr", "isha"],
    });
    expect(adhkarPlacement("nowhere")).toEqual(EMPTY_PLACEMENT);
  });

  it("adds it to a built-in list once, and takes it out again", () => {
    const base = buildZikrListCustomization();
    const placed = placeInCategory(base, "own", true);
    expect(placed.extras).toEqual(["custom:own"]);
    expect(placeInCategory(placed, "own", true)).toBe(placed);
    expect(placeInCategory(placed, "own", false).extras).toEqual([]);
    expect(placeInCategory(base, "own", false)).toBe(base);
  });

  it("adds it to a custom list at a target, once, and removes it", () => {
    const placed = placeInList(LIST, "own", true, 7);
    expect(placed.items).toEqual([
      { ref: "zikr:m1", target: 1 },
      { ref: "custom:own", target: 7 },
    ]);
    expect(placeInList(placed, "own", true, 9)).toBe(placed);
    expect(placeInList(placed, "own", false).items).toEqual(LIST.items);
    expect(placeInList(LIST, "own", false)).toBe(LIST);
  });
});

describe("undo puts a removed item back exactly", () => {
  const ownId = scopedZikrId("after_prayer", customRef("own"));
  const before = buildZikrListCustomization({
    categoryId: "after_prayer",
    extras: ["zikr:e1", "custom:own", "zikr:m1"],
    targets: { [ownId]: 9 },
    order: ["a1", ownId, "after_prayer~zikr:e1"],
    afterSalah: { [ownId]: { prayers: ["isha"] } },
  });

  it("restores an added item's place, order, target and salah in a built-in list", () => {
    const slot = defined(categoryItemSlot(before, ownId));
    const removed = removeCategoryExtra(before, ownId);
    expect(removed.afterSalah).toBeUndefined();

    expect(restoreCategoryItem(removed, slot)).toEqual(before);
    // Already back (a second Undo, or it was re-added): nothing changes.
    expect(restoreCategoryItem(before, slot)).toBe(before);
  });

  it("has no slot for a native item or one that isn't in the list", () => {
    expect(categoryItemSlot(before, "a1")).toBeUndefined();
    expect(categoryItemSlot(before, scopedZikrId("after_prayer", zikrRef("m2")))).toBeUndefined();
  });

  it("restores a custom list entry in its place with its target", () => {
    const list = buildCustomZikrList({
      items: [
        { ref: "zikr:m1", target: 1 },
        { ref: "custom:own", target: 4 },
        { ref: "zikr:m2", target: 2 },
      ],
    });
    const slot = defined(listItemSlot(list, "custom:own"));
    const edited = { ...removeListItem(list, "custom:own"), title: "Renamed meanwhile" };

    expect(restoreListItem(edited, slot)).toEqual({ ...list, title: "Renamed meanwhile" });
    expect(restoreListItem(list, slot)).toBe(list);
    expect(listItemSlot(list, "custom:none")).toBeUndefined();
  });

  it("takes every slot a personal zikr holds before it is deleted", () => {
    const list = buildCustomZikrList({ items: [{ ref: "custom:own", target: 4 }] });
    expect(adhkarSlots("own", { customizations: { after_prayer: before }, lists: [list] })).toEqual(
      {
        categories: {
          after_prayer: {
            ref: "custom:own",
            extraIndex: 1,
            orderIndex: 1,
            target: 9,
            afterSalah: { prayers: ["isha"] },
          },
        },
        lists: { [list.id]: { index: 0, item: { ref: "custom:own", target: 4 } } },
      },
    );
  });
});

describe("custom lists", () => {
  const LIST_ID = "zlist_1";

  beforeEach(() =>
    seedLists({
      lists: [
        buildCustomZikrList({
          id: LIST_ID,
          items: [
            { ref: "custom:own", target: 5 },
            { ref: "zikr:m1", target: 2 },
            { ref: "custom:deleted", target: 1 },
          ],
        }),
      ],
    }),
  );

  it("resolves items in order with each item's own target", () => {
    expect(customZikrListItems(LIST_ID)).toEqual([
      expect.objectContaining({
        id: `${LIST_ID}~custom:own`,
        categoryId: "anytime",
        targetCount: 5,
      }),
      expect.objectContaining({ id: `${LIST_ID}~zikr:m1`, title: "Morning one", targetCount: 2 }),
    ]);
  });

  it("counts and moves over the items that show (a deleted personal zikr stays put)", () => {
    const list = defined(getZikrListsSnapshot().lists[0], "list");
    expect(liveListItemCount(list)).toBe(2);
    expect(isRefLive("custom:deleted")).toBe(false);
    expect(isRefLive("custom:own")).toBe(true);
    const withGapFirst = {
      ...list,
      items: [list.items[2], ...list.items.slice(0, 2)],
    } as typeof list;
    // Only a dangling ref is above "own": there is nowhere to move it.
    expect(moveListItem(withGapFirst, "custom:own", -1)).toBe(withGapFirst);
    const gapBetween = {
      ...list,
      items: [list.items[0], list.items[2], list.items[1]],
    } as typeof list;
    expect(moveListItem(gapBetween, "zikr:m1", -1).items.map((item) => item.ref)).toEqual([
      "zikr:m1",
      "custom:deleted",
      "custom:own",
    ]);
  });

  it("is empty for a list that no longer exists", () => {
    expect(customZikrListItems("zlist_gone")).toEqual([]);
  });

  it("runs the same items in a guided session", () => {
    expect(sessionItems(customListScope(LIST_ID))).toEqual(customZikrListItems(LIST_ID));
  });

  it("counts an item complete once it reaches its list target", () => {
    expect(
      customListProgress(LIST_ID, { [`${LIST_ID}~custom:own`]: 5, [`${LIST_ID}~zikr:m1`]: 1 }),
    ).toEqual({ completed: 1, total: 2, remainingReps: 1 });
  });

  it("previews what a ref would add", () => {
    expect(previewZikrRef(customRef("own"))).toMatchObject({ title: "My own", targetCount: 4 });
    expect(previewZikrRef(zikrRef("missing"))).toBeUndefined();
  });
});

describe("edge cases of the list helpers", () => {
  const lookup = (id: string) => [M1, M2, M3, E1, A1].find((item) => item.id === id);

  it("bumps the snapshot version on every install", () => {
    const before = getZikrListsVersion();
    seedLists({});
    expect(getZikrListsVersion()).toBe(before + 1);
  });

  it("rejects a scoped id or ref whose ref is malformed", () => {
    expect(parseScopedZikrId("morning~bogus:1")).toBeUndefined();
    expect(resolveRefItem("morning", "bogus:1" as never, "morning", lookup)).toBeUndefined();
    expect(isRefLive("bogus:1" as never)).toBe(false);
  });

  it.each<[unknown, boolean]>([
    ["06:45", true],
    ["23:59", true],
    ["24:00", false],
    ["6:45", false],
    [645, false],
  ])("accepts %p as a reminder time: %p", (value, expected) => {
    expect(isReminderTime(value)).toBe(expected);
  });

  it.each<[unknown, boolean]>([
    ["zikr:m1", true],
    ["custom:own", true],
    ["other:x", false],
    [null, false],
  ])("accepts %p as a list ref: %p", (value, expected) => {
    expect(isZikrListRef(value)).toBe(expected);
  });

  it("keeps optional-Salah picks among the meaningful after-Salah fields", () => {
    expect(salahFields({ optionalPrayers: ["witr"], prayers: [], optional: false })).toEqual({
      optionalPrayers: ["witr"],
    });
  });

  it("turns a personal zikr into an item with its reference and target only when set", () => {
    expect(
      adhkarAsZikrItem(
        buildCustomAdhkar({ id: "r", reference: "Muslim 2723", targetCount: 3 }),
        "x",
        "anytime",
      ),
    ).toMatchObject({ reference: "Muslim 2723", targetCount: 3 });
    const plain = adhkarAsZikrItem(buildCustomAdhkar({ id: "p" }), "y", "anytime");
    expect(plain).not.toHaveProperty("reference");
    expect(plain).not.toHaveProperty("targetCount");
  });

  it("lists every built-in as shown, at its own target (1 when it has none), without edits", () => {
    const untargeted = buildZikrItem({ id: "m0", targetCount: 0 });
    expect(resolveCategoryEntries("morning", [M3, untargeted], lookup)).toEqual([
      { item: M3, native: true, hidden: false, defaultTarget: 7 },
      { item: untargeted, native: true, hidden: false, defaultTarget: 1 },
    ]);
  });

  it("leaves a custom list alone when moving a ref it does not hold", () => {
    const list = buildCustomZikrList({ items: [{ ref: "zikr:m1", target: 1 }] });
    expect(moveListItem(list, "zikr:m2", 1)).toBe(list);
  });

  it("restores an added item that had no order, target or Salah fields", () => {
    const itemId = scopedZikrId("morning", zikrRef("e1"));
    const before = buildZikrListCustomization({ extras: ["zikr:e1"] });
    const slot = defined(categoryItemSlot(before, itemId));
    expect(slot).toEqual({ ref: "zikr:e1", extraIndex: 0 });

    const removed = removeCategoryExtra(before, itemId);
    expect(restoreCategoryItem(removed, slot)).toEqual(before);
  });

  it("restores an added item missing from the user's order without re-ordering", () => {
    const itemId = scopedZikrId("morning", zikrRef("e1"));
    const before = buildZikrListCustomization({ extras: ["zikr:e1"], order: ["m2", "m1"] });
    const slot = defined(categoryItemSlot(before, itemId));
    expect(slot.orderIndex).toBeUndefined();

    expect(restoreCategoryItem(removeCategoryExtra(before, itemId), slot)).toEqual(before);
  });

  it("takes a personal zikr's slots from the installed lists by default", () => {
    const list = buildCustomZikrList({ items: [{ ref: "custom:own", target: 2 }] });
    seedLists({ lists: [list] });
    expect(adhkarSlots("own")).toEqual({
      categories: {},
      lists: { [list.id]: { index: 0, item: { ref: "custom:own", target: 2 } } },
    });
  });
});
