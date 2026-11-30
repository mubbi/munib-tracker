import type { AdminRole } from "@munib-tracker/db/schema";
import { describe, expect, it, vi } from "vitest";
import {
  type AdminAccessStore,
  type AdminAccessTransaction,
  changeAdminAccess,
  wouldRemoveLastSuperAdmin,
} from "./admin-access";
import type { ActionContext } from "./auth/action-guards";

vi.mock("./db", () => ({ getDb: vi.fn() }));

type Admin = { id: number; role: AdminRole; enabled: boolean };

/**
 * In-memory admin_users / admin_sessions. `lockForAccessChange` models
 * SELECT … FOR UPDATE: the lock is held until the transaction ends, so a second
 * transaction waits and then reads the committed state (READ COMMITTED re-check).
 */
function fakeAdminDb(admins: Admin[], sessionsByAdmin: Record<number, number>) {
  const state = {
    admins: admins.map((a) => ({ ...a })),
    sessions: { ...sessionsByAdmin },
    audits: [] as { action: string; targetId?: string; metadata?: Record<string, unknown> }[],
  };
  let lockTail: Promise<void> = Promise.resolve();
  const yieldToOthers = () => new Promise((r) => setTimeout(r, 0));

  const transaction: AdminAccessTransaction = async (work) => {
    let release: () => void = () => {};
    const writes: (() => void)[] = [];
    const store: AdminAccessStore = {
      async lockForAccessChange(targetId) {
        const previous = lockTail;
        lockTail = new Promise<void>((resolve) => {
          release = resolve;
        });
        await previous;
        await yieldToOthers();
        return state.admins
          .filter((a) => a.id === targetId || (a.role === "super_admin" && a.enabled))
          .map((a) => ({ ...a }));
      },
      async applyChange(targetId, change) {
        await yieldToOthers();
        writes.push(() => {
          const admin = state.admins.find((a) => a.id === targetId);
          if (!admin) return;
          if (change.kind === "role") admin.role = change.role;
          else admin.enabled = change.enabled;
        });
      },
      async revokeSessions(targetId) {
        const count = state.sessions[targetId] ?? 0;
        writes.push(() => {
          state.sessions[targetId] = 0;
        });
        return count;
      },
      async writeAudit(entry) {
        writes.push(() => {
          state.audits.push(entry);
        });
      },
    };
    try {
      const result = await work(store);
      for (const write of writes) write(); // commit
      return result;
    } finally {
      release();
    }
  };
  return { state, transaction };
}

function ctxFor(adminUserId: number): ActionContext {
  return {
    sessionId: adminUserId,
    adminUserId,
    email: `a${adminUserId}@x.co`,
    role: "super_admin",
  };
}

describe("changeAdminAccess — last super_admin guard", () => {
  it("lets only one of two super_admins demoting each other at the same moment succeed", async () => {
    const db = fakeAdminDb(
      [
        { id: 1, role: "super_admin", enabled: true },
        { id: 2, role: "super_admin", enabled: true },
      ],
      {},
    );
    const results = await Promise.allSettled([
      changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "role", role: "support" }),
      changeAdminAccess(db.transaction, ctxFor(2), 1, { kind: "role", role: "support" }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "last_super_admin" });
    expect(db.state.admins.filter((a) => a.role === "super_admin" && a.enabled)).toHaveLength(1);
  });

  it("serialises a concurrent disable + demote of the only two super_admins", async () => {
    const db = fakeAdminDb(
      [
        { id: 1, role: "super_admin", enabled: true },
        { id: 2, role: "super_admin", enabled: true },
        { id: 3, role: "super_admin", enabled: false },
      ],
      {},
    );
    await Promise.allSettled([
      changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "enabled", enabled: false }),
      changeAdminAccess(db.transaction, ctxFor(2), 1, { kind: "role", role: "ops" }),
    ]);
    expect(db.state.admins.filter((a) => a.role === "super_admin" && a.enabled)).toHaveLength(1);
  });

  it("allows demoting a super_admin while another active one remains", async () => {
    const db = fakeAdminDb(
      [
        { id: 1, role: "super_admin", enabled: true },
        { id: 2, role: "super_admin", enabled: true },
        { id: 3, role: "super_admin", enabled: true },
      ],
      {},
    );
    await expect(
      changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "role", role: "support" }),
    ).resolves.toBeDefined();
  });

  it("blocks changing your own role or disabling yourself", async () => {
    const db = fakeAdminDb([{ id: 1, role: "super_admin", enabled: true }], {});
    await expect(
      changeAdminAccess(db.transaction, ctxFor(1), 1, { kind: "enabled", enabled: false }),
    ).rejects.toMatchObject({ code: "self_change" });
  });

  it("pure guard ignores non-super_admin and already-disabled targets", () => {
    const locked = [{ id: 1, role: "super_admin" as const, enabled: true }];
    expect(
      wouldRemoveLastSuperAdmin(
        locked,
        { id: 1, role: "super_admin", enabled: true },
        {
          kind: "role",
          role: "super_admin",
        },
      ),
    ).toBe(false);
    expect(
      wouldRemoveLastSuperAdmin(
        locked,
        { id: 9, role: "ops", enabled: true },
        {
          kind: "enabled",
          enabled: false,
        },
      ),
    ).toBe(false);
  });
});

describe("changeAdminAccess — session revocation", () => {
  const base = (): Admin[] => [
    { id: 1, role: "super_admin", enabled: true },
    { id: 2, role: "support", enabled: true },
  ];

  it("deletes the admin's sessions when they are disabled", async () => {
    const db = fakeAdminDb(base(), { 2: 3 });
    await expect(
      changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "enabled", enabled: false }),
    ).resolves.toEqual({ revokedSessions: 3 });
    expect(db.state.sessions[2]).toBe(0);
    expect(db.state.audits[0]).toMatchObject({
      action: "disable_admin_user",
      targetId: "2",
      metadata: { revokedSessions: 3 },
    });
  });

  it("deletes the admin's sessions when their role changes", async () => {
    const db = fakeAdminDb(base(), { 2: 2 });
    await changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "role", role: "ops" });
    expect(db.state.sessions[2]).toBe(0);
    expect(db.state.audits[0]).toMatchObject({
      action: "update_admin_role",
      metadata: { role: "ops", previousRole: "support" },
    });
  });

  it("keeps sessions on re-enable and on a no-op role submit", async () => {
    const db = fakeAdminDb(base(), { 2: 2 });
    await changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "role", role: "support" });
    await changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "enabled", enabled: true });
    expect(db.state.sessions[2]).toBe(2);
  });

  it("commits nothing when the guard rejects", async () => {
    const db = fakeAdminDb(
      [
        { id: 1, role: "super_admin", enabled: true },
        { id: 2, role: "super_admin", enabled: true },
      ],
      {
        2: 1,
      },
    );
    // Disable 2, then try to disable 1 from 2's (stale) context: the second must fail.
    await changeAdminAccess(db.transaction, ctxFor(1), 2, { kind: "enabled", enabled: false });
    await expect(
      changeAdminAccess(db.transaction, ctxFor(2), 1, { kind: "enabled", enabled: false }),
    ).rejects.toMatchObject({ code: "last_super_admin" });
    expect(db.state.admins.find((a) => a.id === 1)?.enabled).toBe(true);
    expect(db.state.audits).toHaveLength(1);
  });
});
