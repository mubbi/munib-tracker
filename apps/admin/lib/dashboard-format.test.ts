import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it, vi } from "vitest";
import { totalUsersHint } from "./dashboard-format";
import { buildUserTotalsQuery } from "./queries/metrics";

vi.mock("./db", () => ({ getDb: vi.fn() }));

describe("dashboard Total users card", () => {
  it("shows sign-ups for the selected preset period", () => {
    expect(totalUsersHint({ periodSignups: 1234, signups30d: 9, preset: "7d" })).toBe(
      "+1,234 in the last 7 days",
    );
    expect(totalUsersHint({ periodSignups: 0, signups30d: 9, preset: "365d" })).toBe(
      "+0 in the last 365 days",
    );
  });

  it("describes a custom range", () => {
    expect(
      totalUsersHint({
        periodSignups: 5,
        signups30d: 9,
        preset: "custom",
        from: new Date(2026, 0, 1),
        to: new Date(2026, 0, 31),
      }),
    ).toBe("+5 from Jan 1, 2026 to Jan 31, 2026");
  });

  it("falls back to the last 30 days without a period", () => {
    expect(totalUsersHint({ periodSignups: undefined, signups30d: 42 })).toBe(
      "+42 in the last 30 days",
    );
  });

  it("counts the all-time total without a WHERE and the period in a FILTER (one scan)", () => {
    const db = drizzle.mock({ schema });
    const filtered = buildUserTotalsQuery(db, { from: new Date("2026-01-01T00:00:00Z") }).toSQL();
    expect(filtered.sql.trim()).toMatch(/from "users"$/);
    expect(filtered.sql).toMatch(
      /count\(\*\), count\(\*\) filter \(where "users"\."createdAt" >= \$\d+\)/,
    );
    const allTime = buildUserTotalsQuery(db, {}).toSQL();
    expect(allTime.sql).toContain("count(*) filter (where true)");
  });
});
