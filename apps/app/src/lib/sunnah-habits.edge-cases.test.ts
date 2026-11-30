import { SUNNAH_HABITS } from "@munib-tracker/shared/content/sunnah-habits";
import { SUNNAH_HABITS_MAX_SELECTED } from "@munib-tracker/shared/types";
import { addDays } from "@munib-tracker/shared/utils";

import {
  COUNT_TARGET_MAX,
  habitCheckKey,
  habitProgress,
  habitsDoneLast,
  isQuranRecitationHabit,
  markSpotlightSeen,
  mostConsistentHabit,
  moveHabit,
  pickSpotlight,
  pruneOldChecks,
  removeHabit,
  reorderHabits,
  resolveHabit,
  sanitizeSunnahHabits,
  WEEK_STRIP_DAYS,
  weekSummary,
} from "@/lib/sunnah-habits";
import { defined } from "@/test-support/assert";
import { buildHabitContext, buildSunnahHabitsState } from "@/test-support/fixtures/seasonal";

const DAY = "2026-11-23";
const NOW = new Date("2026-11-23T08:00:00.000Z");

describe("sanitizeSunnahHabits — untrusted shapes", () => {
  it("treats non-array lists and missing maps as empty", () => {
    expect(
      sanitizeSunnahHabits({ selected: "miswak", custom: { id: "custom:a" }, checks: undefined }),
    ).toEqual({ selected: [], custom: [], checks: {}, spotlightSeen: {} });
    expect(sanitizeSunnahHabits("nope")).toEqual({
      selected: [],
      custom: [],
      checks: {},
      spotlightSeen: {},
    });
  });

  it("drops custom habits that are not objects or have no string title", () => {
    const state = sanitizeSunnahHabits({
      custom: ["custom:a", null, { id: "custom:b", title: 4 }, { id: "custom:c", title: "Ok" }],
    });
    expect(state.custom).toEqual([{ id: "custom:c", title: "Ok" }]);
  });

  it("caps the selection at the maximum", () => {
    const ids = SUNNAH_HABITS.map((h) => h.id);
    expect(ids.length).toBeGreaterThan(SUNNAH_HABITS_MAX_SELECTED);
    expect(sanitizeSunnahHabits({ selected: ids }).selected).toHaveLength(
      SUNNAH_HABITS_MAX_SELECTED,
    );
  });

  it("keeps valid user targets (rounded, capped) and drops invalid ones", () => {
    const state = sanitizeSunnahHabits({
      targets: { salawat: 12.4, smile: 5000, miswak: 0, bad: "x" },
    });
    expect(state.targets).toEqual({ salawat: 12, smile: COUNT_TARGET_MAX });
  });
});

describe("resolving and progress", () => {
  it("uses a custom habit's own target", () => {
    const state = buildSunnahHabitsState({
      custom: [{ id: "custom:read", title: "Read", target: 5 }],
    });
    expect(resolveHabit(state, "custom:read")).toMatchObject({ target: 5, isCount: true });
  });

  it("treats a custom habit without a target as yes/no", () => {
    const state = buildSunnahHabitsState({ custom: [{ id: "custom:walk", title: "Walk" }] });
    expect(resolveHabit(state, "custom:walk")).toMatchObject({ target: 1, isCount: false });
  });

  it("reads zero for a tasbeeh-linked habit with no count that day", () => {
    const state = buildSunnahHabitsState({ selected: ["istighfar_100"] });
    const habit = defined(resolveHabit(state, "istighfar_100"), "istighfar");
    const ctx = buildHabitContext({ zikrCountsFor: () => ({ other: 3 }) });
    expect(habitProgress(state, habit, DAY, ctx)).toEqual({
      value: 0,
      target: 100,
      done: false,
      derivedFrom: "zikr:anytime-istighfar",
    });
  });

  it("leaves daily sadaqah open with no log and no tick", () => {
    const state = buildSunnahHabitsState({ selected: ["daily_sadaqah"] });
    const habit = defined(resolveHabit(state, "daily_sadaqah"), "sadaqah");
    expect(habitProgress(state, habit, DAY, buildHabitContext())).toEqual({
      value: 0,
      target: 1,
      done: false,
    });
  });
});

describe("summaries", () => {
  const state = buildSunnahHabitsState({
    selected: ["miswak", "smile", "spread_salam"],
    checks: {
      [habitCheckKey("miswak", DAY)]: 1,
      [habitCheckKey("smile", DAY)]: 1,
      [habitCheckKey("smile", addDays(DAY, -1))]: 1,
      [habitCheckKey("miswak", addDays(DAY, -1))]: 1,
      [habitCheckKey("miswak", addDays(DAY, -2))]: 1,
    },
  });

  it("keeps the first habit with the most days as the most consistent", () => {
    expect(mostConsistentHabit(state, DAY, buildHabitContext())).toEqual({
      id: "miswak",
      days: 3,
    });
  });

  it("builds the week strip oldest → newest", () => {
    const week = weekSummary(state, DAY, buildHabitContext());
    expect(week).toHaveLength(WEEK_STRIP_DAYS);
    expect(week[0]).toEqual({ date: addDays(DAY, -6), done: 0, total: 3 });
    expect(week.at(-2)).toEqual({ date: addDays(DAY, -1), done: 2, total: 3 });
    expect(week.at(-1)).toEqual({ date: DAY, done: 2, total: 3 });
    expect(weekSummary(state, DAY, buildHabitContext(), 2).map((d) => d.date)).toEqual([
      addDays(DAY, -1),
      DAY,
    ]);
  });

  it("settles done habits at the bottom, keeping order within each part", () => {
    expect(habitsDoneLast(state, DAY, buildHabitContext()).map((h) => h.id)).toEqual([
      "spread_salam",
      "miswak",
      "smile",
    ]);
  });
});

describe("spotlight", () => {
  it("falls back to every candidate when all were shown recently", () => {
    const seen = Object.fromEntries(SUNNAH_HABITS.map((h) => [h.id, addDays(DAY, -1)]));
    const state = buildSunnahHabitsState({ spotlightSeen: seen });
    const pick = pickSpotlight(state, DAY);
    expect(SUNNAH_HABITS.map((h) => h.id)).toContain(pick);
  });

  it("records the day a habit was shown, once", () => {
    const state = buildSunnahHabitsState();
    const seen = markSpotlightSeen(state, "smile", DAY);
    expect(seen.spotlightSeen).toEqual({ smile: DAY });
    expect(markSpotlightSeen(seen, "smile", DAY)).toBe(seen);
  });
});

describe("list mutations", () => {
  const state = buildSunnahHabitsState({ selected: ["miswak", "smile", "spread_salam"] });

  it("ignores removing an unselected habit and keeps custom defs when removing a catalog one", () => {
    expect(removeHabit(state, "salawat", NOW)).toBe(state);
    const withCustom = buildSunnahHabitsState({
      selected: ["miswak"],
      custom: [{ id: "custom:a", title: "A" }],
    });
    const next = removeHabit(withCustom, "miswak", NOW);
    expect(next.selected).toEqual([]);
    expect(next.custom).toBe(withCustom.custom);
  });

  it("ignores moves of unknown habits or past either end", () => {
    expect(moveHabit(state, "nope", 1, NOW)).toBe(state);
    expect(moveHabit(state, "miswak", -1, NOW)).toBe(state);
    expect(moveHabit(state, "spread_salam", 1, NOW)).toBe(state);
  });

  it("reorders to a permutation of the selection only", () => {
    expect(reorderHabits(state, ["miswak", "smile"], NOW)).toBe(state);
    expect(reorderHabits(state, ["miswak", "miswak", "smile"], NOW)).toBe(state);
    expect(reorderHabits(state, ["miswak", "smile", "salawat"], NOW)).toBe(state);
    expect(reorderHabits(state, ["miswak", "smile", "spread_salam"], NOW)).toBe(state);
    expect(reorderHabits(state, ["spread_salam", "miswak", "smile"], NOW)).toEqual({
      ...state,
      selected: ["spread_salam", "miswak", "smile"],
      listUpdatedAt: NOW.toISOString(),
    });
  });

  it("stamps the list with the current time by default", () => {
    jest.useFakeTimers({ now: NOW });
    try {
      expect(reorderHabits(state, ["smile", "miswak", "spread_salam"]).listUpdatedAt).toBe(
        NOW.toISOString(),
      );
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("pruneOldChecks", () => {
  it("prunes stale stamps alone and treats keys without a date as old", () => {
    const state = buildSunnahHabitsState({
      checks: { malformed: 1 },
      checkStamps: { [habitCheckKey("miswak", "2026-01-01")]: "2026-01-01T00:00:00.000Z" },
    });
    const pruned = pruneOldChecks(state, DAY);
    expect(pruned.checks).toEqual({});
    expect(pruned.checkStamps).toEqual({});
    expect(pruned.prunedBefore).toBe(addDays(DAY, -120));
  });

  it("returns the same state when nothing is old, and keeps a later prunedBefore", () => {
    const fresh = buildSunnahHabitsState({ checks: { [habitCheckKey("miswak", DAY)]: 1 } });
    expect(pruneOldChecks(fresh, DAY)).toBe(fresh);

    const later = buildSunnahHabitsState({
      checks: { [habitCheckKey("miswak", "2026-01-01")]: 1 },
      prunedBefore: "2026-11-01",
    });
    expect(pruneOldChecks(later, DAY).prunedBefore).toBe("2026-11-01");
  });
});

describe("isQuranRecitationHabit", () => {
  it("flags only the Qur'an recitation habits", () => {
    expect(isQuranRecitationHabit("mulk_nightly")).toBe(true);
    expect(isQuranRecitationHabit("miswak")).toBe(false);
    expect(isQuranRecitationHabit("custom:x")).toBe(false);
  });
});
