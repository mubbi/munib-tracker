import "server-only";
import { adminBroadcastsTable } from "@munib-tracker/db/schema";
import { desc } from "drizzle-orm";
import { getDb } from "@/lib/db";

/** Newest-first broadcast history page (`offset` from `pageOffset(page)`). */
export async function listAdminBroadcasts(limit = 20, offset = 0) {
  const db = getDb();
  return db
    .select()
    .from(adminBroadcastsTable)
    .orderBy(desc(adminBroadcastsTable.createdAt), desc(adminBroadcastsTable.id))
    .limit(limit)
    .offset(offset);
}

export type AdminBroadcastRow = Awaited<ReturnType<typeof listAdminBroadcasts>>[number];
