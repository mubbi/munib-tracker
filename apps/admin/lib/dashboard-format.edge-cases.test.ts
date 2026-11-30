import { describe, expect, it } from "vitest";
import { totalUsersHint } from "./dashboard-format";

const from = new Date(2026, 0, 1);
const to = new Date(2026, 0, 31);

describe("totalUsersHint open-ended custom ranges", () => {
  it("describes a range with only a start date", () => {
    expect(totalUsersHint({ periodSignups: 3, signups30d: 9, preset: "custom", from })).toBe(
      "+3 since Jan 1, 2026",
    );
  });

  it("describes a range with only an end date", () => {
    expect(totalUsersHint({ periodSignups: 3, signups30d: 9, to })).toBe("+3 until Jan 31, 2026");
  });

  it("falls back to a generic label without a preset or dates", () => {
    expect(totalUsersHint({ periodSignups: 1500, signups30d: 9 })).toBe(
      "+1,500 in the selected period",
    );
    expect(totalUsersHint({ periodSignups: 0, signups30d: 9, preset: "custom" })).toBe(
      "+0 in the selected period",
    );
  });

  it("uses both dates when no preset is given", () => {
    expect(totalUsersHint({ periodSignups: 2, signups30d: 9, from, to })).toBe(
      "+2 from Jan 1, 2026 to Jan 31, 2026",
    );
  });
});
