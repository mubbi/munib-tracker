import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { buildClaimUsersQuery, userTimeZoneSql } from "./userLocalAudience";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));

const dialect = new PgDialect();

describe("user_local delivery claims", () => {
  it("inserts delivery rows only while the broadcast is active and returns just the new ones", () => {
    const { sql, params } = dialect.sqlToQuery(
      buildClaimUsersQuery(7, [
        "00000000-0000-4000-8000-000000000001",
        "00000000-0000-4000-8000-000000000002",
      ]),
    );
    expect(sql).toMatch(/insert into "admin_broadcast_deliveries"/);
    expect(sql).toMatch(/on conflict do nothing\s+returning "user_id"/);
    expect(sql).toMatch(/b\.status in \(\$\d+, \$\d+, \$\d+\)/);
    expect(params).toEqual(
      expect.arrayContaining([
        7,
        "pending",
        "scheduled",
        "processing",
        "00000000-0000-4000-8000-000000000002",
      ]),
    );
  });

  it("takes the zone of the user's most recently updated token, UTC when none", () => {
    const { sql, params } = dialect.sqlToQuery(userTimeZoneSql);
    expect(sql).toMatch(/order by pt\."updatedAt" desc nulls last, pt\.id desc\s+limit 1/);
    expect(sql).not.toContain('"timeZone" is not null');
    expect(params).toEqual(["UTC"]);
  });
});
