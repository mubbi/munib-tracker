import type { ZikrItem, ZikrProgress } from "@munib-tracker/shared/types";

import {
  adhkarDayResult,
  adhkarSetHistory,
  adhkarSetKey,
  adhkarSetsForDay,
  trackedAdhkarScopes,
  zikrCountsByDate,
} from "@/lib/adhkar-history";
import { loadZikrItemsSyncForTests } from "@/lib/search-corpora-test-loader";
import { __setZikrItemsForTests } from "@/lib/zikr";
import { __resetZikrListsForTests, setZikrListsSnapshot } from "@/lib/zikr-lists";
import { buildCustomZikrList } from "@/test-support/fixtures/zikr";

function item(overrides: Partial<ZikrItem> & Pick<ZikrItem, "id" | "categoryId">): ZikrItem {
  return { title: overrides.id, arabic: "", transliteration: "", translation: "", ...overrides };
}

const ITEMS: ZikrItem[] = [
  item({ id: "m-1", categoryId: "morning", targetCount: 3 }),
  item({ id: "a-tasbih", categoryId: "after_prayer", targetCount: 33 }),
  item({ id: "a-weak", categoryId: "after_prayer", targetCount: 7, optional: true }),
  item({ id: "w-1", categoryId: "after_prayer", targetCount: 3, prayers: ["witr"] }),
];

function entry(
  zikrId: string,
  date: string,
  count: number,
  prayerId?: ZikrProgress["prayerId"],
): ZikrProgress {
  return { id: `${zikrId}-${date}`, zikrId, date, count, target: count, completed: true, prayerId };
}

beforeEach(() => __setZikrItemsForTests(ITEMS));
afterAll(() => __setZikrItemsForTests(loadZikrItemsSyncForTests()));

const set = (rows: ReturnType<typeof adhkarSetsForDay>, key: string) =>
  rows.find((row) => adhkarSetKey(row.scope) === key);

describe("adhkar history (per date, per salah)", () => {
  it("never credits one salah's adhkar to another", () => {
    const counts =
      zikrCountsByDate([
        entry("a-tasbih", "2026-11-20", 33, "fajr"),
        entry("a-tasbih", "2026-11-20", 10, "dhuhr"),
        // Legacy record from before per-salah logging: belongs to no salah.
        entry("a-tasbih", "2026-11-20", 33),
      ]).get("2026-11-20") ?? {};
    const day = adhkarSetsForDay(counts);
    expect(set(day, "after_prayer:fajr")).toMatchObject({ done: true, started: true });
    expect(set(day, "after_prayer:dhuhr")).toMatchObject({ done: false, started: true });
    expect(set(day, "after_prayer:asr")).toMatchObject({ done: false, started: false });
    // Optional weak-chain adhkar never block a set.
    expect(set(day, "after_prayer:fajr")?.total).toBe(1);
  });

  it("counts done and partial days per set across a range", () => {
    const history = adhkarSetHistory(
      [
        entry("a-tasbih", "2026-11-18", 33, "fajr"),
        entry("a-tasbih", "2026-11-19", 33, "fajr"),
        entry("a-tasbih", "2026-11-20", 5, "fajr"),
        entry("m-1", "2026-11-19", 3),
        entry("w-1", "2026-11-20", 3, "witr"),
        // Outside the range — ignored.
        entry("a-tasbih", "2026-11-10", 33, "fajr"),
      ],
      "2026-11-18",
      "2026-11-20",
    );
    const row = (key: string) => history.find((h) => adhkarSetKey(h.scope) === key);
    expect(row("after_prayer:fajr")).toMatchObject({ doneDays: 2, partialDays: 1, days: 3 });
    expect(row("morning")).toMatchObject({ doneDays: 1, partialDays: 0, days: 3 });
    expect(row("after_prayer:witr")).toMatchObject({ doneDays: 1 });
    expect(row("after_prayer:isha")).toMatchObject({ doneDays: 0, partialDays: 0 });
  });
});

describe("own lists and frozen days", () => {
  const LIST_KEY = "list:zl";
  const LIST_ITEM = "zl~zikr:m-1";

  beforeEach(() =>
    setZikrListsSnapshot({
      customizations: {},
      lists: [
        buildCustomZikrList({
          id: "zl",
          title: "Commute",
          items: [{ ref: "zikr:m-1", target: 2 }],
        }),
      ],
      adhkar: [],
    }),
  );
  afterEach(() => __resetZikrListsForTests());

  it("tracks each own list after the daily sets, under its own key", () => {
    const keys = trackedAdhkarScopes().map(adhkarSetKey);
    expect(keys.at(-1)).toBe(LIST_KEY);
    expect(keys.slice(0, -1)).not.toContain(LIST_KEY);
  });

  it("freezes a day's results: own lists included, sets with nothing to recite left out", () => {
    const result = adhkarDayResult({ [LIST_ITEM]: 2, "m-1": 1 });

    expect(result[LIST_KEY]).toEqual({ completed: 1, total: 1, started: true });
    expect(result.morning).toEqual({ completed: 0, total: 1, started: true });
    // No evening adhkar in this corpus: nothing to keep for it.
    expect(result.evening).toBeUndefined();
  });

  it("reads past days as they were frozen, and today from the live lists", () => {
    const history = adhkarSetHistory(
      [entry("m-1", "2026-11-19", 3), entry(LIST_ITEM, "2026-11-20", 2)],
      "2026-11-18",
      "2026-11-20",
      {
        // The 18th was frozen done (its list was shorter then) — no counts needed now.
        "2026-11-18": { morning: { completed: 2, total: 2, started: true } },
        // Frozen before the list existed: the list has no result that day.
        "2026-11-19": { morning: { completed: 1, total: 2, started: true } },
        // Today is live: this stale record is ignored.
        "2026-11-20": { [LIST_KEY]: { completed: 0, total: 1, started: false } },
      },
      "2026-11-20",
    );
    const row = (key: string) => history.find((h) => adhkarSetKey(h.scope) === key);

    expect(row("morning")).toMatchObject({ doneDays: 1, partialDays: 1, days: 3 });
    expect(row(LIST_KEY)).toMatchObject({ title: "Commute", doneDays: 1, partialDays: 0 });
  });
});
