import { drizzle } from "drizzle-orm/node-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { audienceWhereClause } from "../notifications/broadcastFilters";
import { AUTH_SESSION_LAST_ACTIVE_SQL } from "../query-conditions";
import { updateContentReportStatus } from "./reports";

vi.mock("@/lib/db", () => ({ getDb: () => drizzle.mock() }));
vi.mock("../db", () => ({ getDb: () => drizzle.mock() }));

const dialect = new PgDialect();

describe("auth-session activity", () => {
  it("uses the last refresh (rotatedAt), falling back to sign-in time", () => {
    expect(dialect.sqlToQuery(AUTH_SESSION_LAST_ACTIVE_SQL).sql).toBe(
      'coalesce("auth_sessions"."rotatedAt", "auth_sessions"."createdAt")',
    );
  });

  it("broadcast activity filters compare last activity, not createdAt", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const where = audienceWhereClause(
      "all_linked",
      { activeWithinDays: 7, inactiveForDays: 30 },
      now,
    );
    if (!where) throw new Error("expected a where clause");
    const { sql, params } = dialect.sqlToQuery(where);
    expect(
      sql.match(/coalesce\("auth_sessions"\."rotatedAt", "auth_sessions"\."createdAt"\) >= \$\d+/g),
    ).toHaveLength(2);
    expect(sql).toMatch(/not exists/);
    // UTC cut-offs bound as Dates — never `now()`, which follows the DB session TimeZone.
    expect(sql).not.toMatch(/now\(\)/);
    expect(params).toContainEqual(new Date("2026-12-15T12:00:00Z"));
    expect(params).toContainEqual(new Date("2026-11-22T12:00:00Z"));
  });
});

describe("updateContentReportStatus", () => {
  function fakeDb(
    current: { status: string; adminNotes: string | null } | null = {
      status: "pending",
      adminNotes: null,
    },
  ) {
    const captured: { set?: Record<string, unknown>; locked?: string } = {};
    const db = {
      // select(...).from(...).where(...).for("update").limit(1) — the previous row.
      select: () => ({
        from: () => ({
          where: () => ({
            for: (strength: string) => {
              captured.locked = strength;
              return { limit: async () => (current ? [current] : []) };
            },
          }),
        }),
      }),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          captured.set = values;
          return { where: () => ({ returning: async () => [{ id: "r1" }] }) };
        },
      }),
    };
    return { db: db as unknown as Parameters<typeof updateContentReportStatus>[2], captured };
  }
  const id = "00000000-0000-4000-8000-000000000001";

  it("keeps the first resolution time when a resolved report is re-saved", async () => {
    const { db, captured } = fakeDb();
    await updateContentReportStatus(id, { status: "completed", adminNotes: "x" }, db);
    const resolvedAt = captured.set?.resolvedAt;
    expect(resolvedAt).toBeTruthy();
    const query = dialect.sqlToQuery(resolvedAt as Parameters<typeof dialect.sqlToQuery>[0]);
    expect(query.sql).toBe('coalesce("content_reports"."resolvedAt", $1::timestamp)');
    expect(query.params[0]).toBeInstanceOf(Date);
  });

  it("clears the resolution time when a report is reopened", async () => {
    const { db, captured } = fakeDb();
    await updateContentReportStatus(id, { status: "in_review" }, db);
    expect(captured.set?.resolvedAt).toBeNull();
  });

  it("returns the previous status and notes read under a row lock", async () => {
    const { db, captured } = fakeDb({ status: "in_review", adminNotes: "old" });
    await expect(updateContentReportStatus(id, { status: "completed" }, db)).resolves.toEqual({
      id: "r1",
      previousStatus: "in_review",
      previousNotes: "old",
    });
    expect(captured.locked).toBe("update");
  });

  it("returns null (and updates nothing) for a missing report", async () => {
    const { db, captured } = fakeDb(null);
    await expect(updateContentReportStatus(id, { status: "completed" }, db)).resolves.toBeNull();
    expect(captured.set).toBeUndefined();
  });
});
