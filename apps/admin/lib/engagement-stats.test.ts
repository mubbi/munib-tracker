import { describe, expect, it } from "vitest";
import {
  buildCohorts,
  buildFeatureAdoption,
  CLOSURE_REASON_LABELS,
  closureReasonLabel,
  cohortStart,
  FEATURE_GROUPS,
  formatRate,
} from "./engagement-stats";

describe("FEATURE_GROUPS", () => {
  it("maps each sync entity to at most one feature", () => {
    const entities = FEATURE_GROUPS.flatMap((g) => g.entities);
    expect(new Set(entities).size).toBe(entities.length);
    expect(new Set(FEATURE_GROUPS.map((g) => g.key)).size).toBe(FEATURE_GROUPS.length);
  });

  it("leaves settings-only entities out", () => {
    const entities = new Set(FEATURE_GROUPS.flatMap((g) => g.entities));
    for (const settings of [
      "preferences",
      "location",
      "tours_seen",
      "data_reset",
      "vault_keyring",
    ]) {
      expect(entities.has(settings), settings).toBe(false);
    }
  });
});

describe("buildFeatureAdoption", () => {
  it("zero-fills, sorts by users and computes the share of syncing people", () => {
    const rows = [
      { key: "zikr", users: "8", active30d: "3" },
      { key: "salah", users: 10, active30d: 9 },
    ];
    const adoption = buildFeatureAdoption(rows, 20);
    expect(adoption).toHaveLength(FEATURE_GROUPS.length);
    expect(adoption[0]).toMatchObject({ key: "salah", users: 10, active30d: 9, share: 0.5 });
    expect(adoption[1]).toMatchObject({ key: "zikr", users: 8, active30d: 3, share: 0.4 });
    expect(adoption.at(-1)?.users).toBe(0);
  });

  it("reads null counts as zero and breaks ties by label", () => {
    const adoption = buildFeatureAdoption([{ key: "coach", users: null, active30d: null }], 5);
    expect(adoption.find((f) => f.key === "coach")).toMatchObject({
      users: 0,
      active30d: 0,
      share: 0,
    });
    const labels = adoption.map((f) => f.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });

  it("has no share when nobody syncs", () => {
    expect(buildFeatureAdoption([], 0).every((f) => f.share === null)).toBe(true);
  });
});

describe("buildCohorts", () => {
  const now = new Date("2026-12-21T12:00:00Z");

  it("only reports a window once every member could have reached it", () => {
    const [old, recent] = buildCohorts(
      [
        { week: "2026-12-14", size: 10, d1: 4, d7: 0, d30: 0 },
        { week: "2026-10-05", size: "20", d1: "10", d7: "5", d30: "2" },
      ],
      now,
    );
    expect(old).toEqual({ week: "2026-10-05", size: 20, rates: { 1: 0.5, 7: 0.25, 30: 0.1 } });
    // Week of Dec 14 → day-1 window closes Dec 22: not mature yet.
    expect(recent?.rates).toEqual({ 1: null, 7: null, 30: null });
  });

  it("matures the day-1 rate eight days after the week starts", () => {
    const [cohort] = buildCohorts([{ week: "2026-12-13", size: 4, d1: 1, d7: 0, d30: 0 }], now);
    expect(cohort?.rates[1]).toBe(0.25);
    expect(cohort?.rates[7]).toBeNull();
  });

  it("reads null counts as zero", () => {
    const [cohort] = buildCohorts(
      [{ week: "2025-01-06", size: null, d1: null, d7: null, d30: null }],
      now,
    );
    expect(cohort).toEqual({ week: "2025-01-06", size: 0, rates: { 1: null, 7: null, 30: null } });
    const [partial] = buildCohorts(
      [{ week: "2025-01-06", size: 5, d1: undefined, d7: null, d30: null }],
      now,
    );
    expect(partial?.rates).toEqual({ 1: 0, 7: 0, 30: 0 });
  });

  it("guards an empty cohort", () => {
    const [cohort] = buildCohorts([{ week: "2025-01-06", size: 0, d1: 0, d7: 0, d30: 0 }], now);
    expect(cohort?.rates).toEqual({ 1: null, 7: null, 30: null });
  });
});

describe("formatting", () => {
  it("formats rates", () => {
    expect(formatRate(0.4251)).toBe("42.5%");
    expect(formatRate(null)).toBe("—");
  });

  it("labels closure reasons and falls back for unknown codes", () => {
    expect(closureReasonLabel("not_using")).toBe(CLOSURE_REASON_LABELS.not_using);
    expect(closureReasonLabel("new_reason")).toBe("new reason");
  });
});

describe("cohortStart", () => {
  it("returns the ISO Monday (UTC) N weeks back", () => {
    // 2026-12-21 is a Monday; 2026-12-27 a Sunday.
    expect(cohortStart(new Date("2026-12-21T05:00:00Z"), 0).toISOString()).toBe(
      "2026-12-21T00:00:00.000Z",
    );
    expect(cohortStart(new Date("2026-12-27T23:00:00Z"), 1).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    );
  });
});
