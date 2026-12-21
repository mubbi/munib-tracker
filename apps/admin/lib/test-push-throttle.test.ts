import { describe, expect, it, vi } from "vitest";
import type { AuditInput } from "./audit";
import {
  claimTestPushSlot,
  TEST_PUSH_THROTTLE_MS,
  type TestPushThrottleDeps,
  type TestPushThrottleStore,
} from "./test-push-throttle";

vi.mock("./db", () => ({ getDb: vi.fn() }));

const USER = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-21T12:00:00Z");
const pending: AuditInput = {
  adminUserId: 1,
  adminEmail: "support@example.com",
  adminRole: "support",
  action: "send_test_push",
  targetType: "user",
  targetId: USER,
  metadata: { tokens: 2, status: "pending" },
};

/**
 * In-memory stand-in for Postgres: an audit list plus a per-key mutex that
 * behaves like `pg_advisory_xact_lock` (held until the transaction ends).
 */
function fakeDb(initial: { createdAt: Date; targetId: string }[] = []) {
  const audit = [...initial];
  const locks = new Map<string, Promise<void>>();
  let nextId = 1;
  const hasRecent = async (userId: string, since: Date) =>
    audit.some((row) => row.targetId === userId && row.createdAt >= since);

  const transaction: TestPushThrottleDeps["transaction"] = async (work) => {
    const held: (() => void)[] = [];
    const store: TestPushThrottleStore = {
      async lock(userId) {
        while (locks.has(userId)) await locks.get(userId);
        let release!: () => void;
        locks.set(
          userId,
          new Promise<void>((resolve) => {
            release = resolve;
          }),
        );
        held.push(() => {
          locks.delete(userId);
          release();
        });
      },
      hasRecent,
      async insertAudit(entry) {
        // Yield so a concurrent claim gets a chance to interleave.
        await new Promise((resolve) => setTimeout(resolve, 1));
        audit.push({ createdAt: NOW, targetId: entry.targetId ?? "" });
        return nextId++;
      },
    };
    try {
      return await work(store);
    } finally {
      for (const release of held) release();
    }
  };
  return { audit, hasRecent, transaction };
}

function deps(
  redis: Awaited<ReturnType<TestPushThrottleDeps["redisClaim"]>>[] | "unavailable",
  db = fakeDb(),
): TestPushThrottleDeps & { db: ReturnType<typeof fakeDb> } {
  const answers = redis === "unavailable" ? null : [...redis];
  return {
    db,
    redisClaim: vi.fn(async () => (answers ? (answers.shift() ?? "taken") : "unavailable")),
    hasRecent: db.hasRecent,
    transaction: db.transaction,
    now: () => NOW,
  };
}

describe("claimTestPushSlot — Redis configured", () => {
  it("lets exactly one of two quick submits through", async () => {
    const d = deps(["claimed", "taken"]);
    const results = await Promise.allSettled([
      claimTestPushSlot(d, USER, pending),
      claimTestPushSlot(d, USER, pending),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toMatchObject({
      code: "test_push_throttled",
    });
  });

  it("writes no pending row (the outcome row is written after the send)", async () => {
    const d = deps(["claimed"]);
    await expect(claimTestPushSlot(d, USER, pending)).resolves.toEqual({ auditId: null });
    expect(d.db.audit).toHaveLength(0);
  });

  it("still refuses when the audit log shows a send in the last minute", async () => {
    const d = deps(
      ["claimed"],
      fakeDb([{ createdAt: new Date(NOW.getTime() - 30_000), targetId: USER }]),
    );
    await expect(claimTestPushSlot(d, USER, pending)).rejects.toMatchObject({
      code: "test_push_throttled",
    });
  });
});

describe("claimTestPushSlot — no Redis (advisory lock + pending audit row)", () => {
  it("lets exactly one of two concurrent submits through", async () => {
    const d = deps("unavailable");
    const results = await Promise.allSettled([
      claimTestPushSlot(d, USER, pending),
      claimTestPushSlot(d, USER, pending),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0]?.status === "fulfilled" && fulfilled[0].value.auditId).toBe(1);
    // Only the winner's pending row exists.
    expect(d.db.audit).toHaveLength(1);
  });

  it("allows a new send once the previous one is older than the window", async () => {
    const d = deps(
      "unavailable",
      fakeDb([{ createdAt: new Date(NOW.getTime() - TEST_PUSH_THROTTLE_MS - 1), targetId: USER }]),
    );
    await expect(claimTestPushSlot(d, USER, pending)).resolves.toEqual({ auditId: 1 });
  });

  it("throttles per user, not globally", async () => {
    const d = deps(
      "unavailable",
      fakeDb([{ createdAt: NOW, targetId: "00000000-0000-4000-8000-000000000002" }]),
    );
    await expect(claimTestPushSlot(d, USER, pending)).resolves.toEqual({ auditId: 1 });
  });
});
