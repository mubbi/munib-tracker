import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localeLabel, platformLabel, providerLabel, totalUsersHint } from "./dashboard-format";
import { buildUserTotalsQuery, signupTrendDaySql } from "./queries/metrics";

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
    // Raw rows first, unfiltered; then people (live linked accounts + verified guests).
    expect(filtered.sql).toMatch(
      /^select count\(\*\), count\(\*\) filter \(where \(\("users"\."accountType" = 'user' and not \(coalesce\("users"\."email", ''\) ~\* '\^deleted_/,
    );
    // Period sign-ups only count people.
    expect(filtered.sql).toMatch(/\) and "users"\."createdAt" >= \$\d+\)/);
    const allTime = buildUserTotalsQuery(db, {}).toSQL();
    expect(allTime.sql).toMatch(/\) and true\)/);
  });

  it("keeps the rolling 7d / 30d sign-ups independent of the period filter", () => {
    const db = drizzle.mock({ schema });
    const { sql, params } = buildUserTotalsQuery(db, {
      from: new Date("2020-01-01T00:00:00Z"),
      to: new Date("2020-02-01T00:00:00Z"),
    }).toSQL();
    // inPeriod, verified, unverified and linked use the range (2 params each) — the
    // two rolling columns add one "since" param each and no range.
    expect(params).toHaveLength(4 * 2 + 2);
    expect(sql.match(/"users"\."createdAt" <= \$\d+/g)).toHaveLength(4);
  });

  it("keeps unverified guests out of every people count", () => {
    const db = drizzle.mock({ schema });
    const { sql } = buildUserTotalsQuery(db, {}).toSQL();
    // Exactly one column (unverifiedGuests) uses the negated human signal.
    expect(sql.match(/'guest' and not \(/g)).toHaveLength(1);
  });
});

describe("signup trend day", () => {
  it("casts the UTC timestamp to a date instead of going through the session time zone", () => {
    const db = drizzle.mock({ schema });
    const { sql } = db.select({ day: signupTrendDaySql() }).from(schema.usersTable).toSQL();
    expect(sql).toMatch(/to_char\("(?:users"\.")?createdAt"::date, 'YYYY-MM-DD'\)/);
    expect(sql).not.toContain("time zone");
  });
});

describe("dashboard chart labels", () => {
  it("labels providers, platforms and locales for people", () => {
    expect(providerLabel("google")).toBe("Google");
    expect(providerLabel("github")).toBe("Github");
    expect(providerLabel(null)).toBe("Unknown");
    expect(platformLabel("ios")).toBe("iOS");
    expect(platformLabel("android-tv")).toBe("Android TV");
    expect(platformLabel("fire-tv")).toBe("Fire TV");
    expect(platformLabel("unknown")).toBe("Unknown");
    expect(platformLabel(null)).toBe("Unknown");
    expect(platformLabel("kaios")).toBe("kaios");
    expect(localeLabel("ar")).toBe("Arabic (ar)");
    expect(localeLabel("zz-invalid-!!")).toBe("zz-invalid-!!");
    expect(localeLabel(undefined)).toBe("Unknown");
  });
});

describe("localeLabel fallbacks", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("keeps a tag with no English name as-is", () => {
    expect(localeLabel("qaa")).toBe("qaa");
  });

  it("returns the raw tag when Intl.DisplayNames is unavailable", async () => {
    vi.resetModules();
    class BrokenDisplayNames {
      constructor() {
        throw new RangeError("unsupported");
      }
    }
    vi.stubGlobal("Intl", { ...Intl, DisplayNames: BrokenDisplayNames });
    const fresh = await import("./dashboard-format");
    expect(fresh.localeLabel("ar")).toBe("ar");
    // The failed lookup is cached; later calls still fall back without retrying.
    expect(fresh.localeLabel("ur")).toBe("ur");
  });
});
