import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAchievementStats } from "../test-support/factories";
import {
  buildActiveDebtGoals,
  buildClearedDebtMilestones,
  summarizeQazaDebt,
  summarizeRozaDebt,
} from "./debt-goals";
import {
  type AchievementStats,
  computeDevotionNoor,
  computeNoorBreakdown,
  evaluateProgression,
  getMilestoneById,
  newlyUnlocked,
  resolveUnlockedMilestones,
  syncAchievementIds,
  totalNoorForDevotionLevel,
} from "./definitions";

const base = makeAchievementStats();

describe.concurrent("evaluateProgression", () => {
  it("returns four infinite track goals when no qaza or roza debt is tracked", () => {
    const state = evaluateProgression(base);
    expect(state.activeGoals).toHaveLength(4);
    expect(state.activeGoals.every((g) => g.trackId !== "qaza" && g.trackId !== "roza")).toBe(true);
  });

  it("adds a dynamic qaza goal when the user tracks qaza debt", () => {
    const state = evaluateProgression({
      ...base,
      qazaDebt: { total: 100, completed: 10, remaining: 90 },
    });
    const qazaGoal = state.activeGoals.find((g) => g.trackId === "qaza");
    expect(qazaGoal?.threshold).toBe(100);
    expect(qazaGoal?.value).toBe(10);
    expect(qazaGoal?.progress).toBeCloseTo(0.1);
  });

  it("hides qaza goals when debt total is zero", () => {
    expect(summarizeQazaDebt([{ remaining: 0, completed: 0 }])).toBeNull();
    const state = evaluateProgression(base);
    expect(state.activeGoals.some((g) => g.trackId === "qaza")).toBe(false);
  });

  it("updates the qaza target when debt changes", () => {
    const smaller = evaluateProgression({
      ...base,
      qazaDebt: { total: 50, completed: 10, remaining: 40 },
    });
    const larger = evaluateProgression({
      ...base,
      qazaDebt: { total: 150, completed: 10, remaining: 140 },
    });
    expect(smaller.activeGoals.find((g) => g.trackId === "qaza")?.threshold).toBe(50);
    expect(larger.activeGoals.find((g) => g.trackId === "qaza")?.threshold).toBe(150);
  });

  it("unlocks qaza cleared milestone when remaining hits zero", () => {
    const state = evaluateProgression({
      ...base,
      qazaDebt: { total: 10, completed: 10, remaining: 0 },
    });
    expect(state.unlockedMilestones.some((m) => m.id === "qaza:debt:10:cleared")).toBe(true);
    expect(state.activeGoals.some((g) => g.trackId === "qaza")).toBe(false);
  });

  it("adds roza goal only when roza debt is tracked", () => {
    const state = evaluateProgression({
      ...base,
      rozaDebt: { total: 30, completed: 5, remaining: 25 },
    });
    const rozaGoal = state.activeGoals.find((g) => g.trackId === "roza");
    expect(rozaGoal?.threshold).toBe(30);
    expect(rozaGoal?.value).toBe(5);
  });

  it("unlocks based on infinite track thresholds", () => {
    const state = evaluateProgression({ ...base, prayersCompleted: 1, streak: 3 });
    expect(state.unlockedMilestones.some((m) => m.id === "salah:1")).toBe(true);
    expect(state.activeGoals.find((g) => g.trackId === "streak")?.progress).toBeCloseTo(3 / 7);
  });
});

describe.concurrent("debt helpers", () => {
  it("summarizes qaza and roza debt totals", () => {
    expect(
      summarizeQazaDebt([
        { remaining: 5, completed: 10 },
        { remaining: 2, completed: 3 },
      ]),
    ).toEqual({ total: 20, completed: 13, remaining: 7 });

    expect(summarizeRozaDebt({ remaining: 4, completed: 6 })).toEqual({
      total: 10,
      completed: 6,
      remaining: 4,
    });
  });

  it("builds active goals only while debt remains", () => {
    expect(
      buildActiveDebtGoals({
        qaza: { total: 10, completed: 10, remaining: 0 },
        roza: null,
      }),
    ).toHaveLength(0);

    expect(
      buildClearedDebtMilestones({
        qaza: { total: 10, completed: 10, remaining: 0 },
        roza: null,
      }),
    ).toHaveLength(1);
  });
});

describe.concurrent("devotion noor", () => {
  it("only counts qaza and roza noor while debt is tracked", () => {
    const withDebt = computeDevotionNoor({
      ...base,
      qazaDebt: { total: 10, completed: 10, remaining: 0 },
      rozaDebt: { total: 5, completed: 2, remaining: 3 },
    });
    const withoutDebt = computeDevotionNoor(base);
    expect(withDebt).toBe(10 * 15 + 2 * 15);
    expect(withoutDebt).toBe(0);
  });

  it("earns streak noor from the best streak, so a broken streak keeps its noor", () => {
    const running = computeDevotionNoor({ ...base, streak: 30, bestStreak: 30 });
    const broken = computeDevotionNoor({ ...base, streak: 0, bestStreak: 30 });
    expect(broken).toBe(running);
    expect(broken).toBe(30 * 3);
  });

  it("breaks noor down by source, largest first, omitting empty sources", () => {
    const breakdown = computeNoorBreakdown({
      ...base,
      prayersCompleted: 20,
      zikrCompleted: 4,
      perfectDays: 1,
      bestStreak: 2,
    });
    expect(breakdown).toEqual([
      { source: "salah", count: 20, noor: 200 },
      { source: "perfectDay", count: 1, noor: 50 },
      { source: "zikr", count: 4, noor: 20 },
      { source: "streakDay", count: 2, noor: 6 },
    ]);
    expect(breakdown.reduce((sum, e) => sum + e.noor, 0)).toBe(
      computeDevotionNoor({
        ...base,
        prayersCompleted: 20,
        zikrCompleted: 4,
        perfectDays: 1,
        bestStreak: 2,
      }),
    );
  });

  it("uses an ever-increasing noor curve", () => {
    expect(totalNoorForDevotionLevel(2)).toBeGreaterThan(totalNoorForDevotionLevel(1));
  });
});

describe.concurrent("syncAchievementIds", () => {
  it("prunes milestones when stats drop below the threshold", () => {
    const earned = syncAchievementIds({ ...base, prayersCompleted: 5, streak: 7 }, []);
    expect(earned.synced).toEqual(["salah:1", "salah:2", "streak:1", "streak:2", "streak:3"]);

    const pruned = syncAchievementIds({ ...base, prayersCompleted: 2, streak: 3 }, earned.synced);
    expect(pruned.synced).toEqual(["salah:1", "streak:1", "streak:2"]);
    expect(pruned.newlyUnlocked).toEqual([]);
  });

  it("keeps streak milestones after the streak breaks (they follow the best streak)", () => {
    const earned = syncAchievementIds({ ...base, streak: 7, bestStreak: 7 }, []);
    const afterBreak = syncAchievementIds({ ...base, streak: 0, bestStreak: 7 }, earned.synced);
    expect(afterBreak.synced).toEqual(earned.synced);
    expect(afterBreak.synced).toContain("streak:3");
  });

  it("drops cleared debt milestones when debt tracking is removed", () => {
    const cleared = syncAchievementIds(
      { ...base, qazaDebt: { total: 10, completed: 10, remaining: 0 } },
      [],
    );
    expect(cleared.synced).toContain("qaza:debt:10:cleared");

    const reset = syncAchievementIds(base, cleared.synced);
    expect(reset.synced).not.toContain("qaza:debt:10:cleared");
  });
});

describe.concurrent("newlyUnlocked", () => {
  it("returns qaza cleared milestones not already known", () => {
    const stats: AchievementStats = {
      ...base,
      qazaDebt: { total: 10, completed: 10, remaining: 0 },
    };
    const fresh = newlyUnlocked(stats, []);
    expect(fresh).toContain("qaza:debt:10:cleared");
  });
});

describe.concurrent("getMilestoneById", () => {
  it("resolves debt milestones from current stats", () => {
    const stats: AchievementStats = {
      ...base,
      qazaDebt: { total: 100, completed: 100, remaining: 0 },
    };
    expect(getMilestoneById("qaza:debt:100:cleared", stats)?.titleKey).toBe(
      "achievements.debt.qaza.clearedTitle",
    );
  });

  it("uses the total embedded in cleared debt ids", () => {
    const stats: AchievementStats = {
      ...base,
      qazaDebt: { total: 35042, completed: 35042, remaining: 0 },
    };
    const historical = getMilestoneById("qaza:debt:10:cleared", stats);
    expect(historical?.id).toBe("qaza:debt:10:cleared");
    expect(historical?.descriptionParams?.count).toBe(10);
  });
});

describe.concurrent("getMilestoneById (ranks and tracks)", () => {
  it("resolves an earned devotion rank as unlocked whatever the current Noor", () => {
    const rank = getMilestoneById("devotion:3", base);
    expect(rank).toMatchObject({
      id: "devotion:3",
      trackId: "devotion",
      unlocked: true,
      progress: 1,
      threshold: totalNoorForDevotionLevel(3),
      titleKey: "achievements.devotionRank.titles.2",
      descriptionParams: { level: 3, noor: totalNoorForDevotionLevel(3) },
    });
    expect(getMilestoneById("devotion:12")).toMatchObject({
      titleKey: "achievements.devotionRank.titleFallback",
      titleParams: { level: 12 },
    });
  });

  it("shows progress toward the first rank on the starting rank", () => {
    const start = getMilestoneById("devotion:0", { ...base, prayersCompleted: 5 });
    expect(start).toMatchObject({
      titleKey: "achievements.devotionRank.startingOut",
      descriptionKey: "achievements.devotionRank.beginJourney",
      progress: 0.5,
    });
    expect(start?.descriptionParams).toBeUndefined();
  });

  it("resolves a track level as unlocked, and nothing for an unknown id", () => {
    expect(getMilestoneById("salah:2", base)).toMatchObject({
      id: "salah:2",
      trackId: "salah",
      level: 2,
      unlocked: true,
      value: 0,
    });
    expect(getMilestoneById("hajj:1", base)).toBeUndefined();
  });
});

describe.concurrent("best streak fallback", () => {
  it("uses the current streak when stats carry no best streak", () => {
    const { bestStreak: _omitted, ...withoutBest } = makeAchievementStats({ streak: 9 });
    const fromCurrent = evaluateProgression(withoutBest as AchievementStats);
    const withBest = evaluateProgression(makeAchievementStats({ streak: 9, bestStreak: 9 }));
    expect(fromCurrent.devotion.noor).toBe(withBest.devotion.noor);
    expect(fromCurrent.activeGoals.find((g) => g.trackId === "streak")?.value).toBe(9);
  });
});

describe.concurrent("resolveUnlockedMilestones", () => {
  it("dedupes ids that resolve to the same milestone", () => {
    const stats: AchievementStats = {
      ...base,
      qazaDebt: { total: 35042, completed: 35042, remaining: 0 },
    };
    const milestones = resolveUnlockedMilestones(
      ["qaza:35042", "qaza:debt:35042:cleared", "qaza:debt:10:cleared"],
      stats,
    );
    expect(milestones.map((m) => m.id)).toEqual([
      "qaza:debt:35042:cleared",
      "qaza:debt:10:cleared",
    ]);
  });
});

describe("custom track configs", () => {
  afterEach(() => {
    vi.doUnmock("./tracks");
    vi.resetModules();
  });

  it("reads the current streak, tolerates a zero threshold, and skips unconfigured tracks", async () => {
    vi.resetModules();
    vi.doMock("./tracks", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      PROGRESSION_TRACKS: [
        {
          id: "streak",
          labelKey: "achievements.tracks.streak",
          metric: "streak",
          thresholds: [0, 3],
          incrementAfter: 5,
          titlesCount: 2,
        },
      ],
    }));
    const defs = await import("./definitions");
    const stats = makeAchievementStats({ streak: 4, bestStreak: 10 });

    // Level 1 needs 0 days: earned at once, with no progress ratio to divide by.
    expect(defs.getMilestoneById("streak:1", stats)).toMatchObject({
      threshold: 0,
      value: 4,
      unlocked: true,
      progress: 0,
    });
    // The "streak" metric follows the current streak (4), not the best (10).
    const goal = defs.evaluateProgression(stats).activeGoals.find((g) => g.trackId === "streak");
    expect(goal).toMatchObject({ id: "streak:3", value: 4, threshold: 8, unlocked: false });
    expect(goal?.progress).toBe(0.5);
    // A well-formed id for a track that isn't configured resolves to nothing.
    expect(defs.getMilestoneById("salah:1", stats)).toBeUndefined();
  });
});
