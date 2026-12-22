import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import {
  clearUserPushTokens,
  markAllNotificationsRead,
  revokeAllUserSessions,
  revokeUserSession,
} from "./support";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const USER = "6a1f0c1e-8a52-4a39-9bd8-0b3c2f6c4d11";
const SESSION = "0d6f1b2a-3c4d-4e5f-8a9b-1c2d3e4f5a6b";
const support = {
  sessionId: 1,
  adminUserId: 7,
  email: "help@example.com",
  role: "support" as const,
};

/**
 * Minimal Drizzle stand-in for one transaction: `delete … returning` and
 * `update … returning` yield `changed`, the account lookup yields `account`, and
 * audit inserts are captured so tests can assert the metadata.
 */
function fakeDb(opts: {
  changed: { id: unknown }[];
  account?: { accountType: string; remainingSessions: number };
}) {
  const audits: Record<string, unknown>[] = [];
  const returning = async () => opts.changed;
  const tx = {
    delete: () => ({ where: () => ({ returning }) }),
    update: () => ({ set: () => ({ where: () => ({ returning }) }) }),
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => (opts.account ? [opts.account] : []) }) }),
    }),
    insert: () => ({
      values: (row: Record<string, unknown>) => {
        audits.push(row);
        return { returning: async () => [{ id: audits.length }] };
      },
    }),
  };
  vi.mocked(getDb).mockReturnValue({
    transaction: async (run: (t: typeof tx) => unknown) => run(tx),
  } as never);
  return audits;
}

afterEach(() => {
  vi.mocked(getDb).mockReset();
});

describe("user support actions — validation before any DB access", () => {
  it("rejects non-UUID user and session ids as not_found", async () => {
    await expect(revokeUserSession(support, SESSION, "nope")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(revokeUserSession(support, "nope", USER)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(revokeAllUserSessions(support, "nope")).rejects.toMatchObject({
      code: "not_found",
    });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("refuses roles without support actions", async () => {
    const ops = { ...support, role: "ops" as const };
    await expect(revokeAllUserSessions(ops, USER)).rejects.toMatchObject({ code: "forbidden" });
    await expect(clearUserPushTokens(ops, USER)).rejects.toMatchObject({ code: "forbidden" });
    expect(getDb).not.toHaveBeenCalled();
  });
});

describe("revokeUserSession", () => {
  it("is not_found (and writes no audit row) when the session is already gone", async () => {
    const audits = fakeDb({ changed: [], account: { accountType: "guest", remainingSessions: 0 } });
    await expect(revokeUserSession(support, SESSION, USER)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(audits).toEqual([]);
  });

  it("audits the account type and sessions left (guest un-verification trail)", async () => {
    const audits = fakeDb({
      changed: [{ id: SESSION }],
      account: { accountType: "guest", remainingSessions: 0 },
    });
    await revokeUserSession(support, SESSION, USER);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "revoke_user_session",
      targetId: USER,
      metadata: { sessionId: SESSION, accountType: "guest", remainingSessions: 0 },
    });
  });
});

describe("bulk user actions", () => {
  it("revokeAllUserSessions returns and audits how many sessions ended", async () => {
    const audits = fakeDb({
      changed: [{ id: "a" }, { id: "b" }],
      account: { accountType: "user", remainingSessions: 0 },
    });
    await expect(revokeAllUserSessions(support, USER)).resolves.toEqual({
      revokedSessions: 2,
      accountType: "user",
    });
    expect(audits[0]).toMatchObject({
      action: "revoke_all_user_sessions",
      metadata: { revokedSessions: 2, accountType: "user" },
    });
  });

  it("clearUserPushTokens audits the cleared count", async () => {
    const audits = fakeDb({
      changed: [{ id: 1 }],
      account: { accountType: "guest", remainingSessions: 1 },
    });
    await expect(clearUserPushTokens(support, USER)).resolves.toEqual({
      clearedTokens: 1,
      accountType: "guest",
    });
    expect(audits[0]).toMatchObject({ metadata: { clearedTokens: 1, accountType: "guest" } });
  });

  it("markAllNotificationsRead returns and audits how many were marked", async () => {
    const audits = fakeDb({ changed: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    await expect(markAllNotificationsRead(support, USER)).resolves.toBe(3);
    expect(audits[0]).toMatchObject({
      action: "mark_all_notifications_read",
      metadata: { marked: 3 },
    });
  });
});
