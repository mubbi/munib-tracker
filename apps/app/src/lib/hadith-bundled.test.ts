import {
  __setBundledHadithForTests,
  type BundledHadithCollection,
  ensureBundledCollection,
  ensureBundledCollectionData,
  getBundledCollection,
  getBundledCollectionData,
  getBundledCollections,
  isBundledCollection,
} from "@/lib/hadith-bundled";
import { buildHadithItem } from "@/test-support/fixtures/hadith";

const NAWAWI = "nawawi40";
const RIYAD = "riyad_assalihin";

// jest.setup.ts preloads both collections; restore them after each override.
const preloaded = {
  [NAWAWI]: getBundledCollection(NAWAWI) as BundledHadithCollection,
  [RIYAD]: getBundledCollection(RIYAD) as BundledHadithCollection,
};
afterEach(() => {
  __setBundledHadithForTests(NAWAWI, preloaded[NAWAWI]);
  __setBundledHadithForTests(RIYAD, preloaded[RIYAD]);
});

/** Install a small Nawawi stand-in so section grouping is easy to assert. */
function setup(overrides: Partial<BundledHadithCollection> = {}): BundledHadithCollection {
  const bundled: BundledHadithCollection = {
    collection: getBundledCollections()[0],
    chapters: [
      { id: "1", nameArabic: "النية", nameEnglish: "Intentions" },
      { id: "2", nameArabic: "الإحسان", nameEnglish: "" },
      { id: "3", nameArabic: "", nameEnglish: "" },
      { id: "4", nameArabic: "", nameEnglish: "Empty chapter" },
    ],
    items: [
      buildHadithItem({ number: "1", chapterId: "1" }),
      buildHadithItem({ number: "2", chapterId: "2" }),
      buildHadithItem({ number: "3", chapterId: "3", book: "Explicit book" }),
      buildHadithItem({ number: "4" }),
      buildHadithItem({ number: "5", chapterId: "99" }),
    ],
    ...overrides,
  };
  __setBundledHadithForTests(NAWAWI, bundled);
  return bundled;
}

describe("bundled collection registry", () => {
  it("lists Nawawi and Riyad as bundled", () => {
    expect(getBundledCollections().map((c) => c.id)).toEqual([NAWAWI, RIYAD]);
  });

  it.each([
    [NAWAWI, true],
    [RIYAD, true],
    ["bukhari", false],
  ])("isBundledCollection(%s) → %p", (id, expected) => {
    expect(isBundledCollection(id)).toBe(expected);
  });

  it("returns nothing for a remote collection", async () => {
    expect(getBundledCollection("bukhari")).toBeUndefined();
    expect(getBundledCollectionData("bukhari")).toBeUndefined();
    await expect(ensureBundledCollection("bukhari")).resolves.toBeUndefined();
    await expect(ensureBundledCollectionData("bukhari")).resolves.toBeUndefined();
  });

  it.each([NAWAWI, RIYAD])(
    "ensureBundledCollection(%s) resolves the cached collection",
    async (id) => {
      await expect(ensureBundledCollection(id)).resolves.toBe(
        preloaded[id as keyof typeof preloaded],
      );
    },
  );

  it("ignores test injection for unknown ids", () => {
    __setBundledHadithForTests("bukhari", preloaded[NAWAWI]);
    expect(getBundledCollection("bukhari")).toBeUndefined();
  });
});

describe("getBundledCollectionData", () => {
  it("stamps each item with its chapter title, falling back to Arabic then the chapter id", () => {
    setup();
    const books = getBundledCollectionData(NAWAWI)?.items.map((item) => item.book);
    expect(books).toEqual(["Intentions", "الإحسان", "Explicit book", undefined, undefined]);
  });

  it("builds sections with counts and drops empty chapters", () => {
    setup();
    expect(getBundledCollectionData(NAWAWI)?.sections).toEqual([
      { id: "1", name: "Intentions", count: 1 },
      { id: "2", name: "الإحسان", count: 1 },
      { id: "3", name: "Chapter 3", count: 1 },
    ]);
  });

  it("matches the async variant", async () => {
    setup();
    await expect(ensureBundledCollectionData(NAWAWI)).resolves.toEqual(
      getBundledCollectionData(NAWAWI),
    );
  });

  it("groups the real Riyad collection into non-empty sections", () => {
    const data = getBundledCollectionData(RIYAD);
    expect(data?.sections.length).toBeGreaterThan(1);
    expect(data?.sections.every((s) => s.count > 0)).toBe(true);
  });
});

describe("chunk load failure", () => {
  it("does not memoise a failed collection load, so the next call retries", async () => {
    let attempts = 0;
    const stub = { collection: getBundledCollections()[1], chapters: [], items: [] };
    await jest.isolateModulesAsync(async () => {
      jest.doMock("@/assets/data/hadith/riyad-as-salihin.json", () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError("Failed to fetch");
        return stub;
      });
      // A cold copy: the setup-warmed instance already holds the real corpus.
      const cold =
        jest.requireActual<typeof import("@/lib/hadith-bundled")>("@/lib/hadith-bundled");
      await expect(cold.ensureBundledCollection(RIYAD)).rejects.toThrow("Failed to fetch");
      await expect(cold.ensureBundledCollection(RIYAD)).resolves.toEqual(stub);
    });
    expect(attempts).toBe(2);
  });
});

describe("Nawawi chunk load", () => {
  type Module = typeof import("@/lib/hadith-bundled");
  const matn = (items: BundledHadithCollection["items"]): BundledHadithCollection => ({
    collection: getBundledCollections()[0],
    chapters: [],
    items,
  });

  async function coldLoad(
    matnFactory: () => BundledHadithCollection,
    sharhFactory: () => Record<string, { sharhArabic?: string }>,
    run: (cold: Module) => Promise<void>,
  ): Promise<void> {
    await jest.isolateModulesAsync(async () => {
      jest.doMock("@/assets/data/hadith/nawawi40.json", matnFactory);
      jest.doMock("@/assets/data/hadith/nawawi40-sharh.json", sharhFactory);
      await run(jest.requireActual<Module>("@/lib/hadith-bundled"));
    });
  }

  it("merges the Arabic sharh sidecar without overwriting existing sharh", async () => {
    const bundled = matn([
      buildHadithItem({ id: "nawawi40:1", number: "1" }),
      buildHadithItem({ id: "nawawi40:2", number: "2", sharhArabic: "existing" }),
      buildHadithItem({ id: "nawawi40:3", number: "3" }),
      buildHadithItem({ id: "nawawi40:4", number: "4" }),
    ]);
    await coldLoad(
      () => bundled,
      () => ({
        "nawawi40:1": { sharhArabic: "  شرح  " },
        "nawawi40:2": { sharhArabic: "sidecar" },
        "nawawi40:3": { sharhArabic: "   " },
      }),
      async (cold) => {
        const loaded = await cold.ensureBundledCollection(NAWAWI);
        expect(loaded?.items.map((item) => item.sharhArabic)).toEqual([
          "شرح",
          "existing",
          undefined,
          undefined,
        ]);
        // Cached: the sync accessor and a second call return the same object.
        expect(cold.getBundledCollection(NAWAWI)).toBe(loaded);
        await expect(cold.ensureBundledCollection(NAWAWI)).resolves.toBe(loaded);
      },
    );
  });

  it("keeps the matn as-is when the sidecar is empty or fails to load", async () => {
    const bundled = matn([buildHadithItem({ id: "nawawi40:1", number: "1" })]);
    await coldLoad(
      () => bundled,
      () => ({}),
      async (cold) => {
        await expect(cold.ensureBundledCollection(NAWAWI)).resolves.toEqual(bundled);
      },
    );
    await coldLoad(
      () => bundled,
      () => {
        throw new TypeError("Failed to fetch");
      },
      async (cold) => {
        await expect(cold.ensureBundledCollection(NAWAWI)).resolves.toEqual(bundled);
      },
    );
  });

  it("does not memoise a failed matn load, so the next call retries", async () => {
    let attempts = 0;
    const bundled = matn([]);
    await coldLoad(
      () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError("Failed to fetch");
        return bundled;
      },
      () => ({}),
      async (cold) => {
        await expect(cold.ensureBundledCollection(NAWAWI)).rejects.toThrow("Failed to fetch");
        await expect(cold.ensureBundledCollection(NAWAWI)).resolves.toEqual(bundled);
      },
    );
    expect(attempts).toBe(2);
  });
});

describe("chunk load sharing", () => {
  type Module = typeof import("@/lib/hadith-bundled");

  it("shares one in-flight load per collection and accepts ES-module chunks", async () => {
    let nawawiLoads = 0;
    let riyadLoads = 0;
    const nawawi = { collection: getBundledCollections()[0], chapters: [], items: [] };
    const riyad = { collection: getBundledCollections()[1], chapters: [], items: [] };
    await jest.isolateModulesAsync(async () => {
      // `__esModule` without `default`: the loaders must fall back to the module itself.
      jest.doMock("@/assets/data/hadith/nawawi40.json", () => {
        nawawiLoads += 1;
        return { __esModule: true, ...nawawi };
      });
      jest.doMock("@/assets/data/hadith/nawawi40-sharh.json", () => ({
        __esModule: true,
        "nawawi40:1": { sharhArabic: "شرح" },
      }));
      jest.doMock("@/assets/data/hadith/riyad-as-salihin.json", () => {
        riyadLoads += 1;
        return { __esModule: true, ...riyad };
      });
      const cold = jest.requireActual<Module>("@/lib/hadith-bundled");
      const [a, b] = await Promise.all([
        cold.ensureBundledCollection(NAWAWI),
        cold.ensureBundledCollection(NAWAWI),
      ]);
      expect(a).toBe(b);
      expect(a?.collection.id).toBe(NAWAWI);
      const [c, d] = await Promise.all([
        cold.ensureBundledCollection(RIYAD),
        cold.ensureBundledCollection(RIYAD),
      ]);
      expect(c).toBe(d);
      expect(c?.collection.id).toBe(RIYAD);
    });
    expect(nawawiLoads).toBe(1);
    expect(riyadLoads).toBe(1);
  });
});
