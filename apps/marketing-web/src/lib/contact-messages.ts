import { randomUUID } from "node:crypto";
import { contactMessagesTable } from "@munib-tracker/db/schema";
import { and, count, eq, gte, sql } from "drizzle-orm";
import { UNKNOWN_IP } from "./client-ip";
import { getDb } from "./db";

/** Max contact submissions per email address within the rolling window. */
export const CONTACT_RATE_LIMIT = 2;
/** Max contact submissions per client IP within the rolling window (email rotation guard). */
export const CONTACT_IP_RATE_LIMIT = 5;
/** Max submissions per day from clients whose IP is unknown (one shared bucket). */
export const CONTACT_UNKNOWN_IP_RATE_LIMIT = 20;
/** Rolling window for contact rate limiting. */
export const CONTACT_RATE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type InsertContactMessageInput = {
  name: string;
  email: string;
  message: string;
  ipAddress?: string | null;
  userAgent?: string | null;
};

export type ContactInsertResult =
  | { status: "inserted"; id: string }
  | { status: "rate_limited_email" }
  | { status: "rate_limited_ip" };

/**
 * Count-and-insert in one transaction. Transaction-scoped advisory locks
 * (email first, then IP, always in that order so no deadlock cycle) serialise
 * concurrent submissions for the same email / IP, so parallel requests cannot
 * all read a stale count and slip past the limits.
 */
export async function insertContactMessageWithinLimits(
  input: InsertContactMessageInput & { ipLimit: number },
): Promise<ContactInsertResult> {
  const db = getDb();
  const since = new Date(Date.now() - CONTACT_RATE_WINDOW_MS);
  // Defence in depth: a missing / blank address is the shared unknown-IP
  // bucket (never "skip the IP check"), at no looser a limit than that bucket's.
  const ip = input.ipAddress?.trim() || UNKNOWN_IP;
  const ipLimit =
    ip === UNKNOWN_IP ? Math.min(input.ipLimit, CONTACT_UNKNOWN_IP_RATE_LIMIT) : input.ipLimit;

  return db.transaction(async (tx): Promise<ContactInsertResult> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`contact:email:${input.email}`}))`,
    );
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`contact:ip:${ip}`}))`);

    const [byEmail] = await tx
      .select({ count: count() })
      .from(contactMessagesTable)
      .where(
        and(
          eq(contactMessagesTable.email, input.email),
          gte(contactMessagesTable.createdAt, since),
        ),
      );
    if ((byEmail?.count ?? 0) >= CONTACT_RATE_LIMIT) return { status: "rate_limited_email" };

    const [byIp] = await tx
      .select({ count: count() })
      .from(contactMessagesTable)
      .where(
        and(eq(contactMessagesTable.ipAddress, ip), gte(contactMessagesTable.createdAt, since)),
      );
    if ((byIp?.count ?? 0) >= ipLimit) return { status: "rate_limited_ip" };

    const id = randomUUID();
    const now = new Date();
    await tx.insert(contactMessagesTable).values({
      id,
      name: input.name,
      email: input.email,
      message: input.message,
      status: "new",
      ipAddress: ip,
      userAgent: input.userAgent ?? null,
      createdAt: now,
      updatedAt: now,
    });
    return { status: "inserted", id };
  });
}
