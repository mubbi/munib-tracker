import { jsonb, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

/**
 * Remote config (API migration `AdminOpsFollowUps1720000082000`, D85). Keys and
 * value shapes are defined in `@munib-tracker/shared/remote-config`:
 * `switch:<name>` → `{ enabled: boolean }`, `banner` → `RemoteConfigBanner | null`.
 * Admin writes; the API serves the merged view at `GET /api/v1/remote-config`.
 */
export const appRemoteConfigTable = pgTable("app_remote_config", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestamp("updatedAt", { mode: "date" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedByEmail: varchar("updatedByEmail", { length: 320 }),
});

export type AppRemoteConfigRow = typeof appRemoteConfigTable.$inferSelect;
