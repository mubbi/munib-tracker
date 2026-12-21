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
    const where = audienceWhereClause("all_linked", { activeWithinDays: 7, inactiveForDays: 30 });
    if (!where) throw new Error("expected a where clause");
    const { sql } = dialect.sqlToQuery(where);
    expect(
      sql.match(
        /coalesce\("auth_sessions"\."rotatedAt", "auth_sessions"\."createdAt"\) >= now\(\)/g,
      ),
    ).toHaveLength(2);
    expect(sql).not.toMatch(/"auth_sessions"\."createdAt" >= now\(\)/);
  });
});

describe("updateContentReportStatus", () => {
  function fakeDb() {
    const captured: { set?: Record<string, unknown> } = {};
    const db = {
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
    expect(dialect.sqlToQuery(resolvedAt as Parameters<typeof dialect.sqlToQuery>[0]).sql).toBe(
      'coalesce("content_reports"."resolvedAt", now())',
    );
  });

  it("clears the resolution time when a report is reopened", async () => {
    const { db, captured } = fakeDb();
    await updateContentReportStatus(id, { status: "in_review" }, db);
    expect(captured.set?.resolvedAt).toBeNull();
  });
});
