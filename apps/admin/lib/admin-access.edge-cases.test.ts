import * as schema from "@munib-tracker/db/schema";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it, vi } from "vitest";
import {
  type AdminAccessStore,
  type AdminAccessTransaction,
  changeAdminAccess,
  drizzleAdminAccessTransaction,
} from "./admin-access";
import type { ActionContext } from "./auth/action-guards";
import type { AdminDb } from "./db";

vi.mock("./db", () => ({ getDb: vi.fn() }));

const CTX: ActionContext = {
  sessionId: 11,
  adminUserId: 1,
  email: "root@example.com",
  role: "super_admin",
  ipAddress: "203.0.113.9",
};

type Row = { id: number; role: schema.AdminRole; enabled: boolean };

/** Store whose every call is recorded; `rows` is what the row lock returns. */
function recordingTransaction(rows: Row[]) {
  const calls: string[] = [];
  const audits: Parameters<AdminAccessStore["writeAudit"]>[0][] = [];
  const store: AdminAccessStore = {
    lockForAccessChange: vi.fn(async (id: number) => {
      calls.push(`lock:${id}`);
      return rows.map((r) => ({ ...r }));
    }),
    applyChange: vi.fn(async (id: number) => {
      calls.push(`apply:${id}`);
    }),
    revokeSessions: vi.fn(async (id: number) => {
      calls.push(`revoke:${id}`);
      return 4;
    }),
    writeAudit: vi.fn(async (entry) => {
      calls.push("audit");
      audits.push(entry);
    }),
  };
  const transaction: AdminAccessTransaction = vi.fn(async (work) => work(store));
  return { calls, audits, transaction };
}

describe("changeAdminAccess — input checks before any transaction", () => {
  it.each([0, -3, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "rejects target id %s as not_found without opening a transaction",
    async (targetId) => {
      const tx = recordingTransaction([]);
      await expect(
        changeAdminAccess(tx.transaction, CTX, targetId, { kind: "role", role: "ops" }),
      ).rejects.toMatchObject({ name: "AdminActionValidationError", code: "not_found" });
      expect(tx.transaction).not.toHaveBeenCalled();
    },
  );

  it("refuses a self role change with a role-specific message", async () => {
    const tx = recordingTransaction([]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 1, { kind: "role", role: "ops" }),
    ).rejects.toMatchObject({ code: "self_change", message: "You cannot change your own role" });
    expect(tx.transaction).not.toHaveBeenCalled();
  });

  it("refuses self re-enable too (any enabled change on yourself)", async () => {
    const tx = recordingTransaction([]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 1, { kind: "enabled", enabled: true }),
    ).rejects.toMatchObject({
      code: "self_change",
      message: "You cannot disable your own account",
    });
  });
});

describe("changeAdminAccess — inside the transaction", () => {
  it("reports not_found when the locked rows do not include the target (deleted meanwhile)", async () => {
    const tx = recordingTransaction([{ id: 1, role: "super_admin", enabled: true }]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 42, { kind: "enabled", enabled: false }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(tx.calls).toEqual(["lock:42"]);
  });

  it("re-enabling a disabled admin applies the change, keeps sessions and audits enable_admin_user", async () => {
    const tx = recordingTransaction([
      { id: 1, role: "super_admin", enabled: true },
      { id: 5, role: "ops", enabled: false },
    ]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 5, { kind: "enabled", enabled: true }),
    ).resolves.toEqual({ revokedSessions: 0 });
    expect(tx.calls).toEqual(["lock:5", "apply:5", "audit"]);
    expect(tx.audits[0]).toEqual({
      adminUserId: 1,
      adminEmail: "root@example.com",
      adminRole: "super_admin",
      action: "enable_admin_user",
      targetType: "admin_user",
      targetId: "5",
      metadata: { revokedSessions: 0 },
      ipAddress: "203.0.113.9",
    });
  });

  it("a no-op disable of an already-disabled admin writes nothing but the audit row", async () => {
    const tx = recordingTransaction([
      { id: 1, role: "super_admin", enabled: true },
      { id: 5, role: "ops", enabled: false },
    ]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 5, { kind: "enabled", enabled: false }),
    ).resolves.toEqual({ revokedSessions: 0 });
    expect(tx.calls).toEqual(["lock:5", "audit"]);
    expect(tx.audits[0]?.action).toBe("disable_admin_user");
  });

  it("promoting to super_admin revokes the target's sessions (the role in the cookie changed)", async () => {
    const tx = recordingTransaction([
      { id: 1, role: "super_admin", enabled: true },
      { id: 5, role: "support", enabled: true },
    ]);
    await expect(
      changeAdminAccess(tx.transaction, CTX, 5, { kind: "role", role: "super_admin" }),
    ).resolves.toEqual({ revokedSessions: 4 });
    expect(tx.calls).toEqual(["lock:5", "apply:5", "revoke:5", "audit"]);
    expect(tx.audits[0]?.metadata).toEqual({
      role: "super_admin",
      previousRole: "support",
      revokedSessions: 4,
    });
  });

  it("propagates a failing step so the caller's transaction rolls back", async () => {
    const writeAudit = vi.fn(async () => {});
    const failing: AdminAccessTransaction = async (work) =>
      work({
        lockForAccessChange: async () => [
          { id: 1, role: "super_admin", enabled: true },
          { id: 5, role: "support", enabled: true },
        ],
        applyChange: async () => {},
        revokeSessions: async () => {
          throw new Error("deadlock detected");
        },
        writeAudit,
      });
    await expect(
      changeAdminAccess(failing, CTX, 5, { kind: "enabled", enabled: false }),
    ).rejects.toThrow("deadlock detected");
    expect(writeAudit).not.toHaveBeenCalled();
  });
});

/**
 * node-postgres stand-in: records every statement and answers row-lock selects
 * with `lockedRows` (array mode, in select-list order: id, role, enabled).
 */
function fakePgDb(options: { lockedRows: Row[]; revokedIds?: number[]; failOn?: RegExp }) {
  const statements: { text: string; params: unknown[] }[] = [];
  const client = {
    async query(config: string | { text: string; rowMode?: string }, params: unknown[] = []) {
      const text = typeof config === "string" ? config : config.text;
      statements.push({ text, params });
      if (options.failOn?.test(text)) throw new Error("write failed");
      if (/^select .* for update$/.test(text)) {
        return { rows: options.lockedRows.map((r) => [r.id, r.role, r.enabled]), rowCount: 0 };
      }
      if (text.startsWith('delete from "admin_sessions"')) {
        const ids = options.revokedIds ?? [];
        return { rows: ids.map((id) => [id]), rowCount: ids.length };
      }
      if (text.startsWith('insert into "admin_audit_log"')) {
        return { rows: [[99]], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const db = drizzle({ client: client as never, schema }) as unknown as AdminDb;
  return { db, statements };
}

describe("drizzleAdminAccessTransaction", () => {
  it("runs lock → update → session delete → audit inside one BEGIN/COMMIT", async () => {
    const { db, statements } = fakePgDb({
      lockedRows: [
        { id: 1, role: "super_admin", enabled: true },
        { id: 7, role: "support", enabled: true },
      ],
      revokedIds: [31, 32],
    });
    await expect(
      changeAdminAccess(drizzleAdminAccessTransaction(db), CTX, 7, {
        kind: "enabled",
        enabled: false,
      }),
    ).resolves.toEqual({ revokedSessions: 2 });

    const texts = statements.map((s) => s.text);
    expect(texts[0]).toBe("begin");
    expect(texts.at(-1)).toBe("commit");
    expect(texts).toHaveLength(6);

    // Row lock on the target OR every enabled super_admin, in id order, FOR UPDATE.
    const lock = statements[1];
    expect(lock?.text).toMatch(/^select "id", "role", "enabled" from "admin_users"/);
    expect(lock?.text).toMatch(
      /where \("admin_users"\."id" = \$1 or \("admin_users"\."role" = \$2 and "admin_users"\."enabled" = \$3\)\)/,
    );
    expect(lock?.text).toMatch(/order by "admin_users"\."id" asc for update$/);
    expect(lock?.params).toEqual([7, "super_admin", true]);

    const update = statements[2];
    expect(update?.text).toMatch(
      /^update "admin_users" set "enabled" = \$1, "updated_at" = \$2 where "admin_users"\."id" = \$3$/,
    );
    expect(update?.params?.[0]).toBe(false);
    expect(update?.params?.[2]).toBe(7);

    const revoke = statements[3];
    expect(revoke?.text).toMatch(
      /^delete from "admin_sessions" where "admin_sessions"\."admin_user_id" = \$1 returning "id"$/,
    );
    expect(revoke?.params).toEqual([7]);

    const audit = statements[4];
    expect(audit?.text).toMatch(/^insert into "admin_audit_log"/);
    expect(audit?.params).toEqual(
      expect.arrayContaining([
        1,
        "root@example.com",
        "super_admin",
        "disable_admin_user",
        "admin_user",
        "7",
        "203.0.113.9",
      ]),
    );
  });

  it("writes the new role (not enabled) for a role change", async () => {
    const { db, statements } = fakePgDb({
      lockedRows: [
        { id: 1, role: "super_admin", enabled: true },
        { id: 7, role: "support", enabled: true },
      ],
    });
    await changeAdminAccess(drizzleAdminAccessTransaction(db), CTX, 7, {
      kind: "role",
      role: "content",
    });
    const update = statements.find((s) => s.text.startsWith('update "admin_users"'));
    expect(update?.text).toMatch(/^update "admin_users" set "role" = \$1, "updated_at" = \$2 /);
    expect(update?.params?.[0]).toBe("content");
  });

  it("rolls back and writes nothing further when the guard rejects", async () => {
    const { db, statements } = fakePgDb({
      lockedRows: [{ id: 7, role: "super_admin", enabled: true }],
    });
    await expect(
      changeAdminAccess(drizzleAdminAccessTransaction(db), CTX, 7, {
        kind: "role",
        role: "ops",
      }),
    ).rejects.toMatchObject({ code: "last_super_admin" });
    expect(statements.map((s) => s.text.split(" ")[0])).toEqual(["begin", "select", "rollback"]);
  });

  it("rolls back when the audit insert fails (the change never commits without its audit row)", async () => {
    const { db, statements } = fakePgDb({
      lockedRows: [
        { id: 1, role: "super_admin", enabled: true },
        { id: 7, role: "ops", enabled: true },
      ],
      failOn: /^insert into "admin_audit_log"/,
    });
    await expect(
      changeAdminAccess(drizzleAdminAccessTransaction(db), CTX, 7, {
        kind: "role",
        role: "support",
      }),
    ).rejects.toThrow();
    expect(statements.at(-1)?.text).toBe("rollback");
    expect(statements.some((s) => s.text === "commit")).toBe(false);
  });
});
