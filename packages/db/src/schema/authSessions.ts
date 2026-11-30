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
    createdAt: timestampNow("createdAt"),
  },
  // API migration `PushJobReliability1720000017000` names this `IDX_auth_sessions_userId`.
  (table) => [index("IDX_auth_sessions_userId").on(table.userId)],
);

export type AuthSession = typeof authSessionsTable.$inferSelect;
