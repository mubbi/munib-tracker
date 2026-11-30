import { getLocalDateString } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { DB_KEYS } from "@/db/keys";
import { readJSON, writeJSON } from "@/db/store";
import {
  hijriToGregorian,
  resetHijriAdjustmentCacheForTests,
  setHijriAdjustment,
} from "@/lib/hijri";
import { legacyWhiteDayFasts, migrateLegacyWhiteDaysChecklist } from "@/lib/white-days-migration";

const dateOf = (y: number, m: number, d: number) => getLocalDateString(hijriToGregorian(y, m, d));
const TICK = "2026-07-27T18:00:00.000Z";

beforeEach(async () => {
  await AsyncStorage.clear();
  setHijriAdjustment(null);
  resetHijriAdjustmentCacheForTests();
});

const getItemMock = AsyncStorage.getItem as jest.Mock;
const realGetItemImpl = getItemMock.getMockImplementation();

afterEach(() => {
  getItemMock.mockImplementation(realGetItemImpl);
});

/**
 * Serves `replacement` for the checklist key from the second read on — the
 * checklist changed (sync, an old-release device) while the migration ran.
 */
function checklistChangesMidRun(replacement: string): void {
  const real = realGetItemImpl as (key: string) => Promise<string | null>;
  let reads = 0;
  getItemMock.mockImplementation(async (key: string) => {
    if (key !== DB_KEYS.whiteDaysChecklist) return real(key);
    reads += 1;
    return reads === 1 ? real(key) : replacement;
  });
}

describe("legacyWhiteDayFasts row validation", () => {
  it("skips rows whose month key is not a string or names no Hijri month", () => {
    const rows = {
      numeric: { id: "day13", monthKey: 14482, completedAt: TICK },
      zero: { id: "day13", monthKey: "1448-0", completedAt: TICK },
      thirteen: { id: "day13", monthKey: "1448-13", completedAt: TICK },
      ok: { id: "day13", monthKey: "1448-3", completedAt: TICK },
    };
    expect(legacyWhiteDayFasts(rows)).toEqual([
      { key: "ok", date: dateOf(1448, 3, 13), completedAt: TICK },
    ]);
  });

  it("uses the real clock for an unreadable tick time by default", () => {
    const before = Date.now();
    const [fast] = legacyWhiteDayFasts({ x: { id: "day14", monthKey: "1448-3" } });
    expect(Date.parse(fast?.completedAt ?? "")).toBeGreaterThanOrEqual(before);
  });
});

describe("migrateLegacyWhiteDaysChecklist with concurrent checklist writes", () => {
  const rows = {
    kept: { id: "day13", monthKey: "1448-2", completedAt: TICK },
    removed: { id: "day14", monthKey: "1448-2", completedAt: TICK },
    reticked: { id: "day15", monthKey: "1448-2", completedAt: TICK },
  };

  it("marks only untouched rows consumed; removed and rewritten rows are left alone", async () => {
    await writeJSON(DB_KEYS.whiteDaysChecklist, rows);
    const reticked = { ...rows.reticked, completedAt: "2026-08-01T00:00:00.000Z" };
    checklistChangesMidRun(JSON.stringify({ kept: rows.kept, reticked, other: "junk" }));

    expect(await migrateLegacyWhiteDaysChecklist()).toBe(3);
    getItemMock.mockImplementation(realGetItemImpl);

    expect(await readJSON(DB_KEYS.whiteDaysChecklist, {})).toEqual({
      kept: { ...rows.kept, migratedDate: dateOf(1448, 2, 13) },
      reticked,
      other: "junk",
    });
  });

  it("copes with the checklist being wiped to null mid-run", async () => {
    await writeJSON(DB_KEYS.whiteDaysChecklist, rows);
    checklistChangesMidRun("null");

    expect(await migrateLegacyWhiteDaysChecklist()).toBe(3);
    getItemMock.mockImplementation(realGetItemImpl);

    expect(await readJSON(DB_KEYS.whiteDaysChecklist, null)).toEqual({});
    const log = await readJSON<Record<string, { status: string }>>(DB_KEYS.voluntaryFasting, {});
    expect(Object.keys(log)).toHaveLength(3);
  });
});
