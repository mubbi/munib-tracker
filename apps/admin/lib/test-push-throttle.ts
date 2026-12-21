import "server-only";
import { adminAuditLogTable } from "@munib-tracker/db/schema";
import { and, eq, gte, sql } from "drizzle-orm";
import { AdminActionValidationError } from "./action-errors";
import { type AuditInput, writeAuditLog } from "./audit";
import type { AdminDb, AdminExecutor } from "./db";
import { type RedisClaimResult, tryClaimRedisKey } from "./redis/redisCronLock";

/** At most one support test push per user per minute. */
export const TEST_PUSH_THROTTLE_MS = 60_000;

export const TEST_PUSH_AUDIT_ACTION = "send_test_push";

/** Data access for the no-Redis path, bound to ONE open transaction. */
export type TestPushThrottleStore = {
  /** Serialise concurrent claims for the same user (transaction-scoped lock). */
  lock(userId: string): Promise<void>;
  hasRecent(userId: string, since: Date): Promise<boolean>;
  insertAudit(entry: AuditInput): Promise<number>;
};

export type TestPushThrottleDeps = {
  redisClaim(userId: string): Promise<RedisClaimResult>;
  /** Un-locked recent-send check (Redis path: covers sends made while Redis was down). */
  hasRecent(userId: string, since: Date): Promise<boolean>;
  transaction<T>(work: (store: TestPushThrottleStore) => Promise<T>): Promise<T>;
  now(): Date;
};

/**
 * `auditId` is the pending `send_test_push` row the no-Redis path already wrote
 * (update it with the outcome); `null` on the Redis path (write the row after).
 */
export type TestPushSlot = { auditId: number | null };

function throttled(): AdminActionValidationError {
  return new AdminActionValidationError(
    "A test push was sent to this user in the last minute — please wait.",
    "test_push_throttled",
  );
}

/**
 * Claim this minute's test-push slot for `userId` BEFORE anything is sent, so two
 * quick submits (two tabs, a retry) can't both push:
 * - Redis configured: `SET <ns>:test_push:<userId> NX PX 60000` — one winner.
 * - Otherwise: advisory lock on the user → re-check the audit log → insert a
 *   pending audit row, all in one transaction; a concurrent claim waits on the
 *   lock and then sees that row.
 */
export async function claimTestPushSlot(
  deps: TestPushThrottleDeps,
  userId: string,
  pendingAudit: AuditInput,
): Promise<TestPushSlot> {
  const since = new Date(deps.now().getTime() - TEST_PUSH_THROTTLE_MS);
  const claim = await deps.redisClaim(userId);
  if (claim === "taken") throw throttled();
  if (claim === "claimed") {
    if (await deps.hasRecent(userId, since)) throw throttled();
    return { auditId: null };
  }

  const auditId = await deps.transaction(async (store) => {
    await store.lock(userId);
    if (await store.hasRecent(userId, since)) throw throttled();
    return store.insertAudit(pendingAudit);
  });
  return { auditId };
}

async function hasRecentTestPush(db: AdminExecutor, userId: string, since: Date) {
  const [row] = await db
    .select({ id: adminAuditLogTable.id })
    .from(adminAuditLogTable)
    .where(
      and(
        eq(adminAuditLogTable.action, TEST_PUSH_AUDIT_ACTION),
        eq(adminAuditLogTable.targetId, userId),
        gte(adminAuditLogTable.createdAt, since),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Production {@link TestPushThrottleDeps}: admin Redis client + Drizzle. */
export function drizzleTestPushThrottleDeps(db: AdminDb): TestPushThrottleDeps {
  return {
    redisClaim: (userId) => tryClaimRedisKey(`test_push:${userId}`, TEST_PUSH_THROTTLE_MS),
    hasRecent: (userId, since) => hasRecentTestPush(db, userId, since),
    transaction: (work) =>
      db.transaction(async (tx) =>
        work({
          async lock(userId) {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`test_push:${userId}`}))`);
          },
          hasRecent: (userId, since) => hasRecentTestPush(tx, userId, since),
          insertAudit: (entry) => writeAuditLog(entry, tx),
        }),
      ),
    now: () => new Date(),
  };
}
