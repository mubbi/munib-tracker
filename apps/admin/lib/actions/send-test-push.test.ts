import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TestPushThrottleDeps } from "@/lib/test-push-throttle";

const USER = "00000000-0000-4000-8000-000000000001";
const tokens = [{ userId: USER, token: "ExponentPushToken[abc]", platform: "expo" }];

const sendBroadcastPush = vi.fn();
const writeAuditLog = vi.fn(async () => 99);
const updateAuditLogMetadata = vi.fn(async () => undefined);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/queries/users", () => ({ requireUserExists: vi.fn(async () => undefined) }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: async () => tokens }) }),
  }),
}));
vi.mock("@/lib/notifications/pushDelivery", () => ({
  sendBroadcastPush: (...args: unknown[]) => sendBroadcastPush(...args),
}));
vi.mock("@/lib/notifications/broadcastPushLoader", () => ({
  prunePushTokens: vi.fn(async () => undefined),
  recordExpoTickets: vi.fn(async () => undefined),
}));
vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit")>()),
  writeAuditLog: (...args: unknown[]) => writeAuditLog(...(args as [])),
  updateAuditLogMetadata: (...args: unknown[]) => updateAuditLogMetadata(...(args as [])),
}));

const { sendTestPushToUser } = await import("./support");

const ctx = {
  sessionId: 1,
  adminUserId: 1,
  email: "support@example.com",
  role: "support" as const,
};
const stats = {
  expoSent: 1,
  webSent: 0,
  failed: 0,
  timedOut: 0,
  invalidTokens: [],
  expoTickets: [],
};

function throttle(slot: "redis" | "db" | "taken"): TestPushThrottleDeps {
  return {
    redisClaim: async () =>
      slot === "redis" ? "claimed" : slot === "taken" ? "taken" : "unavailable",
    hasRecent: async () => false,
    transaction: async (work) =>
      work({
        lock: async () => undefined,
        hasRecent: async () => false,
        insertAudit: async () => 7,
      }),
    now: () => new Date(),
  };
}

beforeEach(() => {
  sendBroadcastPush.mockReset();
  writeAuditLog.mockClear();
  updateAuditLogMetadata.mockClear();
});

describe("sendTestPushToUser", () => {
  it("never sends when the slot is already taken", async () => {
    await expect(sendTestPushToUser(ctx, USER, throttle("taken"))).rejects.toMatchObject({
      code: "test_push_throttled",
    });
    expect(sendBroadcastPush).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("Redis path: sends, then writes one outcome audit row", async () => {
    sendBroadcastPush.mockResolvedValueOnce(stats);
    await sendTestPushToUser(ctx, USER, throttle("redis"));
    expect(sendBroadcastPush).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "send_test_push",
        targetId: USER,
        metadata: { tokens: 1, expoSent: 1, webSent: 0, failed: 0, pruned: 0 },
      }),
    );
    expect(updateAuditLogMetadata).not.toHaveBeenCalled();
  });

  it("DB path: fills the pending audit row with the outcome instead of adding a second", async () => {
    sendBroadcastPush.mockResolvedValueOnce(stats);
    await sendTestPushToUser(ctx, USER, throttle("db"));
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(updateAuditLogMetadata).toHaveBeenCalledWith(7, {
      tokens: 1,
      expoSent: 1,
      webSent: 0,
      failed: 0,
      pruned: 0,
    });
  });

  it("DB path: marks the pending row as errored when the send throws", async () => {
    sendBroadcastPush.mockRejectedValueOnce(new Error("boom"));
    await expect(sendTestPushToUser(ctx, USER, throttle("db"))).rejects.toThrow("boom");
    expect(updateAuditLogMetadata).toHaveBeenCalledWith(7, { tokens: 1, status: "error" });
  });
});
