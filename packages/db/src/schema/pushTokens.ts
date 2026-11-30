import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { timestampNowOptional } from "./columnHelpers";
import { usersTable } from "./users";

/** Platform: 'expo' = Expo push token; 'web' = Web Push subscription JSON. */
export const pushTokensTable = pgTable(
  "push_tokens",
  {
    id: serial("id").primaryKey(),
    userId: uuid("userId")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    /**
     * SHA-256 hex of the guest device id (API migration
     * `PushJobReliability1720000017000`, same hash as `users.deviceIdHash`). A row
     * not re-registered since may still hold the legacy plaintext.
     */
    deviceId: text("deviceId"),
    /** 'expo' | 'web' */
    platform: text("platform").notNull().default("expo"),
    /** Optional app UI locale for broadcast targeting (e.g. en, ar, ur). */
    locale: text("locale"),
    /** Optional client OS: ios | android | web */
    clientPlatform: text("clientPlatform"),
    /**
     * Device IANA time zone (e.g. `Asia/Karachi`) reported at registration, for
     * per-user local-time broadcasts. NULL for older app builds (API migration
     * `PushTokenTimeZone1720000021000`).
     */
    timeZone: varchar("timeZone", { length: 64 }),
    /** Last Expo push ticket for this token, checked against receipts by the API cron. */
    expoTicketId: varchar("expoTicketId", { length: 64 }),
    expoTicketAt: timestamp("expoTicketAt", { mode: "date" }),
    createdAt: timestampNowOptional("createdAt"),
    updatedAt: timestampNowOptional("updatedAt"),
  },
  (table) => [
    index("push_tokens_userId_idx").on(table.userId),
    uniqueIndex("push_tokens_user_device").on(table.userId, table.deviceId),
    // One row per token; md5 because Web Push subscription JSON can exceed the btree limit.
    uniqueIndex("push_tokens_token_unique").using("btree", sql`md5(${table.token})`),
    index("push_tokens_token_lookup_idx").using("hash", table.token),
    index("push_tokens_timeZone_idx").on(table.timeZone),
    index("push_tokens_expo_ticket_idx")
      .on(table.expoTicketAt)
      .where(sql`${table.expoTicketId} IS NOT NULL`),
  ],
);

export type PushToken = typeof pushTokensTable.$inferSelect;
export type InsertPushToken = typeof pushTokensTable.$inferInsert;
