import { jsonb, pgTable, varchar } from "drizzle-orm/pg-core";
import { timestampNow } from "./columnHelpers";

/**
 * Remote config (API migration `AdminOpsFollowUps1720000082000`, D85). Keys and
 * value shapes are defined in `@munib-tracker/shared/remote-config`:
 * `switch:<name>` → `{ enabled: boolean }`, `banner` → `RemoteConfigBanner | null`.
 * Admin writes; the API serves the merged view at `GET /api/v1/remote-config`.
 * RLS forced by API migration `RemoteConfigRls1720000083000`.
 */
export const appRemoteConfigTable = pgTable("app_remote_config", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestampNow("updatedAt"),
  updatedByEmail: varchar("updatedByEmail", { length: 320 }),
});

export type AppRemoteConfigRow = typeof appRemoteConfigTable.$inferSelect;
