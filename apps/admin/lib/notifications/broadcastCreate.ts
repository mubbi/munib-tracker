import "server-only";
import {
  type AdminBroadcast,
  adminBroadcastsTable,
  type InsertAdminBroadcast,
} from "@munib-tracker/db/schema";
import { eq, sql } from "drizzle-orm";
import { AdminActionValidationError } from "@/lib/action-errors";
import { type AuditInput, writeAuditLog } from "@/lib/audit";
import type { AdminDb } from "@/lib/db";

/**
 * Per-broadcast dedupe prefix derived from the wizard's client-generated request
 * id. It doubles as the idempotency key: `dedupe_key_prefix` is unique per
 * broadcast by construction, so a repeated submit of the same wizard session
 * finds the row it already created instead of inserting a second broadcast.
 * (Inbox dedupe keys are `<prefix>-<userId>`; the push collapse id is the prefix,
 * 52 chars — inside APNs' 64-byte limit.)
 */
export function broadcastDedupePrefix(requestId: string): string {
  return `admin-broadcast-${requestId.toLowerCase()}`;
}

type ExistingBroadcast = Pick<
  AdminBroadcast,
  "id" | "totalUsers" | "scheduleMode" | "createdByAdminId"
>;

/** Data access for {@link createBroadcastOnce}, bound to ONE open transaction. */
export type BroadcastCreateStore = {
  /** Serialise concurrent submits of the same request id (transaction-scoped lock). */
  lockRequest(dedupeKeyPrefix: string): Promise<void>;
  findByDedupePrefix(dedupeKeyPrefix: string): Promise<ExistingBroadcast | null>;
  /** Reserve the id up front so `route_data` (which embeds it) is final on insert. */
  nextBroadcastId(): Promise<number>;
  insert(values: InsertAdminBroadcast & { id: number }): Promise<void>;
  writeAudit(entry: AuditInput): Promise<void>;
};

export type BroadcastCreateTransaction = <T>(
  work: (store: BroadcastCreateStore) => Promise<T>,
) => Promise<T>;

export type CreatedBroadcast = {
  broadcastId: number;
  totalUsers: number;
  scheduled: boolean;
  /** True when this call returned the broadcast an earlier submit already created. */
  replayed: boolean;
};

export type BroadcastDraft = {
  adminUserId: number;
  dedupeKeyPrefix: string;
  totalUsers: number;
  scheduled: boolean;
  /** Final row values for a reserved id (route data embeds the id). */
  values: (id: number) => InsertAdminBroadcast & { id: number };
  audit: (id: number) => AuditInput;
};

/**
 * Create a broadcast exactly once per request id: lock → look for a previous
 * insert → reserve id → insert final values → audit, in one transaction. The row
 * is never visible half-written (no placeholder prefix / missing route data for
 * the cron to pick up), and a failed audit rolls the insert back.
 */
export async function createBroadcastOnce(
  transaction: BroadcastCreateTransaction,
  draft: BroadcastDraft,
): Promise<CreatedBroadcast> {
  return transaction(async (store) => {
    await store.lockRequest(draft.dedupeKeyPrefix);
    const existing = await store.findByDedupePrefix(draft.dedupeKeyPrefix);
    if (existing) {
      if (existing.createdByAdminId !== draft.adminUserId) {
        throw new AdminActionValidationError(
          "This send request was already used. Reload the page and try again.",
        );
      }
      return {
        broadcastId: existing.id,
        totalUsers: existing.totalUsers ?? draft.totalUsers,
        scheduled: existing.scheduleMode !== "immediate",
        replayed: true,
      };
    }
    const id = await store.nextBroadcastId();
    await store.insert(draft.values(id));
    await store.writeAudit(draft.audit(id));
    return {
      broadcastId: id,
      totalUsers: draft.totalUsers,
      scheduled: draft.scheduled,
      replayed: false,
    };
  });
}

/** Drizzle-backed {@link BroadcastCreateTransaction}. */
export function drizzleBroadcastCreateTransaction(db: AdminDb): BroadcastCreateTransaction {
  return (work) =>
    db.transaction(async (tx) =>
      work({
        async lockRequest(prefix) {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${prefix}))`);
        },
        async findByDedupePrefix(prefix) {
          const [row] = await tx
            .select({
              id: adminBroadcastsTable.id,
              totalUsers: adminBroadcastsTable.totalUsers,
              scheduleMode: adminBroadcastsTable.scheduleMode,
              createdByAdminId: adminBroadcastsTable.createdByAdminId,
            })
            .from(adminBroadcastsTable)
            .where(eq(adminBroadcastsTable.dedupeKeyPrefix, prefix))
            .limit(1);
          return row ?? null;
        },
        async nextBroadcastId() {
          const result = await tx.execute<{ id: number }>(
            sql`select nextval(pg_get_serial_sequence('admin_broadcasts', 'id'))::int as id`,
          );
          const id = Number(result.rows[0]?.id);
          if (!Number.isSafeInteger(id) || id <= 0) {
            throw new Error("Could not reserve a broadcast id");
          }
          return id;
        },
        async insert(values) {
          await tx.insert(adminBroadcastsTable).values(values);
        },
        async writeAudit(entry) {
          await writeAuditLog(entry, tx);
        },
      }),
    );
}
