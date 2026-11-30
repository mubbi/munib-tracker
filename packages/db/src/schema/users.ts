import { index, pgTable, text, uuid, varchar } from "drizzle-orm/pg-core";
import { timestampNow } from "./columnHelpers";

/**
 * Mirrors TypeORM `UserEntity` — camelCase column names as created by Munib migrations.
 * User primary keys are UUIDs (not serial ints).
 */
export const usersTable = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    accountType: text("accountType").notNull().$type<"guest" | "user">(),
    provider: text("provider"),
    providerAccountId: text("providerAccountId"),
    email: text("email"),
    displayName: text("displayName"),
    /**
     * Legacy plaintext guest device id. No longer written for new rows (API
     * migration `AuthHardening1720000016000`); read `deviceIdHash` instead.
     */
    deviceId: text("deviceId"),
    /** SHA-256 hex (UTF-8) of the trimmed guest device id — see `hashDeviceId` in the API. */
    deviceIdHash: varchar("deviceIdHash", { length: 64 }),
    reviewReactivationLastWindowKey: text("reviewReactivationLastWindowKey"),
    createdAt: timestampNow("createdAt"),
    updatedAt: timestampNow("updatedAt"),
  },
  (table) => [index("users_email_idx").on(table.email)],
);

export type User = typeof usersTable.$inferSelect;
export type InsertUser = typeof usersTable.$inferInsert;
