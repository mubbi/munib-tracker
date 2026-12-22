import { ZIKR_CATEGORY_IDS } from "@munib-tracker/shared/constants";

import * as contentLoaders from "@/lib/content-loaders";
import {
  ensureZikrCorpus,
  getZikrById,
  ZIKR_CORPUS,
  zikrByCategory,
  zikrCategories,
} from "@/lib/zikr";
import { __resetZikrListsForTests, setZikrListsSnapshot } from "@/lib/zikr-lists";
import { buildCustomZikrList } from "@/test-support/fixtures/zikr";

// jest.setup.ts warms the zikr corpus synchronously.
describe("zikr corpus accessors", () => {
  it("resolves the warmed corpus", async () => {
    expect((await ensureZikrCorpus()).length).toBeGreaterThan(0);
  });

  it("filters items by category", async () => {
    const [category] = ZIKR_CATEGORY_IDS;
    const items = zikrByCategory(category);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.categoryId === category)).toBe(true);
  });

  it("finds an item by id", async () => {
    const [first] = await ensureZikrCorpus();
    expect(getZikrById(first.id)).toEqual(first);
  });

  it.each([undefined, "", "missing"])("returns undefined for id %p", (id) => {
    expect(getZikrById(id)).toBeUndefined();
  });

  it("summarises every category with its label, icon and count", () => {
    const categories = zikrCategories();
    expect(categories.map((c) => c.id)).toEqual(ZIKR_CATEGORY_IDS);
    for (const category of categories) {
      expect(category.count).toBe(zikrByCategory(category.id).length);
      expect(category.label).toBeTruthy();
      expect(category.icon).toBeDefined();
    }
  });
});

describe("ZIKR_CORPUS", () => {
  it("peeks the warmed corpus without loading it", async () => {
    expect(ZIKR_CORPUS.peek()).toBe(await ensureZikrCorpus());
  });
});

describe("list-scoped ids in an own list", () => {
  afterEach(() => __resetZikrListsForTests());

  it("reads an entry with the list's target, and its text alone once it left the list", async () => {
    const [first] = await ensureZikrCorpus();
    setZikrListsSnapshot({
      customizations: {},
      lists: [
        buildCustomZikrList({ id: "zlist_1", items: [{ ref: `zikr:${first.id}`, target: 9 }] }),
      ],
      adhkar: [],
    });

    expect(getZikrById(`zlist_1~zikr:${first.id}`)).toMatchObject({
      title: first.title,
      targetCount: 9,
      categoryId: "anytime",
    });
    // A history row of a list it no longer is in (or a list that is gone).
    expect(getZikrById(`zlist_gone~zikr:${first.id}`)).toMatchObject({
      id: `zlist_gone~zikr:${first.id}`,
      title: first.title,
      categoryId: "anytime",
    });
  });
});

describe("cold corpus load failure", () => {
  it("swallows a failed warm-up from a sync getter and retries on the next call", async () => {
    const [first] = await ensureZikrCorpus();
    const loadZikrItems = jest
      .spyOn(contentLoaders, "loadZikrItems")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce([first]);
    const unhandled = jest.fn();
    process.on("unhandledRejection", unhandled);
    try {
      await jest.isolateModulesAsync(async () => {
        // A cold copy: the setup-warmed instance already holds the corpus.
        const cold = jest.requireActual<typeof import("@/lib/zikr")>("@/lib/zikr");
        expect(cold.zikrByCategory(first.categoryId)).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await expect(cold.ensureZikrCorpus()).resolves.toEqual([first]);
        expect(cold.getZikrById(first.id)).toEqual(first);
      });
      expect(loadZikrItems).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      loadZikrItems.mockRestore();
    }
  });
});
