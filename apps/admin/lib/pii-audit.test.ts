import { adminAuditLogTable } from "@munib-tracker/db/schema";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { headers } from "next/headers";
import { after } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AuditInput, writeAuditLog } from "./audit";
import { getDb } from "./db";
import { getAdminEnv } from "./env";
import { auditPersonalDataAccess, PII_AUDIT_ACTIONS } from "./pii-audit";
import { type PiiAuditDeps, recordPersonalDataAccess } from "./pii-audit-core";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("./db", () => ({ getDb: vi.fn() }));
vi.mock("./audit", () => ({ writeAuditLog: vi.fn(async () => 1) }));
vi.mock("./env", () => ({ getAdminEnv: vi.fn() }));
vi.mock("./pii-audit-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pii-audit-core")>();
  return { ...actual, recordPersonalDataAccess: vi.fn(actual.recordPersonalDataAccess) };
});

const SECRET = "0123456789abcdef0123456789abcdef-test-secret";
const NOW = new Date("2026-11-30T10:00:00Z");
const session = { adminUserId: 4, email: "support@munib.test", role: "support" as const };
const view = {
  kind: "view",
  action: "view_user",
  targetType: "user",
  targetId: "u-1",
} as const;

const dialect = new PgDialect();

/** Drizzle `select … from … where … limit` chain whose result rows are fixed per test. */
function fakeDb(rows: { id: number }[]) {
  const calls = {
    fields: undefined as unknown,
    table: undefined as unknown,
    where: undefined as SQL | undefined,
    limit: undefined as number | undefined,
  };
  const db = {
    select(fields: unknown) {
      calls.fields = fields;
      return {
        from(table: unknown) {
          calls.table = table;
          return {
            where(condition: SQL) {
              calls.where = condition;
              return {
                async limit(n: number) {
                  calls.limit = n;
                  return rows;
                },
              };
            },
          };
        },
      };
    },
  };
  vi.mocked(getDb).mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return calls;
}

/** The deps `auditPersonalDataAccess` handed to the pure core on its last call. */
function lastDeps(): PiiAuditDeps {
  const call = vi.mocked(recordPersonalDataAccess).mock.lastCall;
  if (!call) throw new Error("recordPersonalDataAccess was not called");
  return call[2];
}

function requestHeaders(init: Record<string, string>) {
  vi.mocked(headers).mockResolvedValue(
    new Headers(init) as unknown as Awaited<ReturnType<typeof headers>>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("VERCEL", "");
  vi.mocked(recordPersonalDataAccess).mockClear();
  vi.mocked(writeAuditLog).mockClear();
  vi.mocked(after).mockReset();
  vi.mocked(getAdminEnv).mockReturnValue({ ADMIN_SESSION_SECRET: SECRET } as ReturnType<
    typeof getAdminEnv
  >);
  requestHeaders({ "x-real-ip": "203.0.113.9" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("auditPersonalDataAccess", () => {
  it("re-exports the action names", () => {
    expect(PII_AUDIT_ACTIONS.viewUser).toBe("view_user");
  });

  it("does nothing when there is no event to audit", async () => {
    await expect(auditPersonalDataAccess(session, null)).resolves.toBe("not_applicable");
    expect(headers).not.toHaveBeenCalled();
    expect(recordPersonalDataAccess).not.toHaveBeenCalled();
  });

  it("schedules the write after the response with the request IP and session secret", async () => {
    const calls = fakeDb([]);
    await expect(auditPersonalDataAccess(session, view)).resolves.toBe("scheduled");

    expect(recordPersonalDataAccess).toHaveBeenCalledWith(
      { ...session, ipAddress: "203.0.113.9" },
      view,
      expect.objectContaining({ isPrefetch: false, secret: SECRET }),
    );
    expect(after).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).not.toHaveBeenCalled();

    const task = vi.mocked(after).mock.lastCall?.[0] as () => Promise<void>;
    await task();

    expect(calls.table).toBe(adminAuditLogTable);
    expect(calls.fields).toEqual({ id: adminAuditLogTable.id });
    expect(calls.limit).toBe(1);
    expect(writeAuditLog).toHaveBeenCalledWith({
      adminUserId: 4,
      adminEmail: "support@munib.test",
      adminRole: "support",
      ipAddress: "203.0.113.9",
      action: "view_user",
      targetType: "user",
      targetId: "u-1",
    });
  });

  it("skips the write when the same view was logged within the dedupe window", async () => {
    fakeDb([{ id: 77 }]);
    await auditPersonalDataAccess(session, view);
    const task = vi.mocked(after).mock.lastCall?.[0] as () => Promise<void>;
    await task();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("passes the prefetch flag from the request headers and skips prefetches", async () => {
    requestHeaders({ "next-router-prefetch": "1" });
    await expect(auditPersonalDataAccess(session, view)).resolves.toBe("skipped_prefetch");
    expect(lastDeps().isPrefetch).toBe(true);
    expect(after).not.toHaveBeenCalled();
  });

  it("forwards the write to writeAuditLog and the task to after()", async () => {
    await auditPersonalDataAccess(session, view);
    const deps = lastDeps();
    const entry: AuditInput = {
      adminEmail: "a@munib.test",
      adminRole: "support",
      action: "view_user",
    };
    await expect(deps.write(entry)).resolves.toBeUndefined();
    expect(writeAuditLog).toHaveBeenCalledWith(entry);

    vi.mocked(after).mockClear();
    const task = async () => {};
    deps.schedule(task);
    expect(after).toHaveBeenCalledWith(task);
  });

  it("logs the error name and reports an error when the request headers are unavailable", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(headers).mockRejectedValue(new TypeError("headers() outside a request scope"));
    await expect(auditPersonalDataAccess(session, view)).resolves.toBe("error");
    expect(consoleError).toHaveBeenCalledWith(
      "[admin audit] personal-data view not recorded:",
      "TypeError",
    );
    expect(recordPersonalDataAccess).not.toHaveBeenCalled();
  });

  it("logs 'unknown error' for a non-Error throw", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getAdminEnv).mockImplementation(() => {
      throw "env exploded";
    });
    await expect(auditPersonalDataAccess(session, view)).resolves.toBe("error");
    expect(consoleError).toHaveBeenCalledWith(
      "[admin audit] personal-data view not recorded:",
      "unknown error",
    );
  });
});

describe("recent-row lookup (hasRecent)", () => {
  const since = new Date("2026-11-30T09:59:00Z");

  async function hasRecent(entry: AuditInput, rows: { id: number }[]) {
    const calls = fakeDb(rows);
    await auditPersonalDataAccess(session, view);
    const result = await lastDeps().hasRecent(entry, since);
    if (!calls.where) throw new Error("expected a where clause");
    return { result, query: dialect.sqlToQuery(calls.where) };
  }

  it("matches the admin, action, target and window when all are set", async () => {
    const { result, query } = await hasRecent(
      {
        adminUserId: 4,
        adminEmail: "a@munib.test",
        adminRole: "support",
        action: "view_user",
        targetType: "user",
        targetId: "u-1",
      },
      [{ id: 1 }],
    );
    expect(result).toBe(true);
    expect(query.sql).toBe(
      '("admin_audit_log"."admin_user_id" = $1 and "admin_audit_log"."action" = $2 and ' +
        '"admin_audit_log"."target_type" = $3 and "admin_audit_log"."target_id" = $4 and ' +
        '"admin_audit_log"."created_at" >= $5)',
    );
    expect(query.params.slice(0, 4)).toEqual([4, "view_user", "user", "u-1"]);
    expect(new Date(query.params[4] as string | Date).toISOString()).toBe(since.toISOString());
  });

  it("matches a null admin and omits target filters that are absent", async () => {
    const { result, query } = await hasRecent(
      { adminUserId: null, adminEmail: "a@munib.test", adminRole: "support", action: "x" },
      [],
    );
    expect(result).toBe(false);
    expect(query.sql).toBe(
      '("admin_audit_log"."admin_user_id" is null and "admin_audit_log"."action" = $1 and ' +
        '"admin_audit_log"."created_at" >= $2)',
    );
    expect(query.params[0]).toBe("x");
  });

  it("treats an omitted admin id like a null one", async () => {
    const { query } = await hasRecent(
      {
        adminEmail: "a@munib.test",
        adminRole: "support",
        action: "search_personal_data",
        targetType: "users",
      },
      [],
    );
    expect(query.sql).toContain('"admin_audit_log"."admin_user_id" is null');
    expect(query.sql).toContain('"admin_audit_log"."target_type" = $2');
    expect(query.sql).not.toContain("target_id");
  });
});
