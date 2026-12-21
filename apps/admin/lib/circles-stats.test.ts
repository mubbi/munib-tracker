import { describe, expect, it } from "vitest";
import {
  bucketCircleSizes,
  circleTypeLabel,
  countsByCircleType,
  ratio,
  utcDay,
} from "./circles-stats";

describe("bucketCircleSizes", () => {
  it("folds member counts into fixed buckets", () => {
    const buckets = bucketCircleSizes([
      { members: 1, circles: 4 },
      { members: "2", circles: "3" },
      { members: 4, circles: 2 },
      { members: 5, circles: 1 },
      { members: 40, circles: 1 },
    ]);
    expect(buckets.map((b) => b.value)).toEqual([4, 3, 3, 0, 1]);
  });

  it("treats missing counts as zero and unparseable sizes as the largest bucket", () => {
    const buckets = bucketCircleSizes([
      { members: null, circles: 2 },
      { members: 3, circles: undefined },
      { members: "not-a-number", circles: 5 },
    ]);
    expect(buckets.map((b) => b.value)).toEqual([2, 0, 0, 0, 5]);
  });

  it("returns every bucket at zero for no rows", () => {
    expect(bucketCircleSizes([])).toEqual([
      { label: "Just the owner", value: 0 },
      { label: "2 members", value: 0 },
      { label: "3–5 members", value: 0 },
      { label: "6–10 members", value: 0 },
      { label: "11+ members", value: 0 },
    ]);
  });
});

describe("countsByCircleType", () => {
  it("zero-fills every type in a fixed order", () => {
    expect(countsByCircleType([{ type: "partner", count: "2" }])).toEqual([
      { type: "family", label: "Family", value: 0 },
      { type: "partner", label: "Partner", value: 2 },
      { type: "khatm_group", label: "Group khatm", value: 0 },
    ]);
  });

  it("reads a null count as zero", () => {
    expect(countsByCircleType([{ type: "family", count: null }])[0]).toEqual({
      type: "family",
      label: "Family",
      value: 0,
    });
  });
});

describe("helpers", () => {
  it("labels types, guards ratios and formats UTC days", () => {
    expect(circleTypeLabel("khatm_group")).toBe("Group khatm");
    expect(circleTypeLabel("new_kind")).toBe("new kind");
    expect(ratio(1, 4)).toBe(0.25);
    expect(ratio(1, 0)).toBeNull();
    expect(utcDay(new Date("2026-12-21T23:59:00Z"))).toBe("2026-12-21");
  });
});
