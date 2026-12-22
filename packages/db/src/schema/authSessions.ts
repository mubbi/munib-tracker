import { index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { timestampNow } from "./columnHelpers";
import { usersTable } from "./users";

export const authSessionsTable = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("userId")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    refreshToken: text("refreshToken").notNull().unique(),
    refreshExpiresAt: timestamp("refreshExpiresAt", { mode: "date" }).notNull(),
    /** Refresh-token reuse detection (API migration `AuthHardening1720000016000`). */
    previousRefreshToken: varchar("previousRefreshToken", { length: 64 }),
    rotatedAt: timestamp("rotatedAt", { mode: "date" }),
    rotatedTokenSealed: varchar("rotatedTokenSealed", { length: 255 }),
    /** Client X-App-Version / X-App-Platform at issue or last rotation (API migration 1720000082000, D82). */
    appVersion: varchar("appVersion", { length: 32 }),
    appPlatform: varchar("appPlatform", { length: 16 }),
    lastSeenAt: timestamp("lastSeenAt", { mode: "date" }),
    createdAt: timestampNow("createdAt"),
  },
  // API migration `PushJobReliability1720000017000` names this `IDX_auth_sessions_userId`.
  (table) => [index("IDX_auth_sessions_userId").on(table.userId)],
);

export type AuthSession = typeof authSessionsTable.$inferSelect;
