import {
  customType,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * `sync_records.data` is a `text` column holding JSON (TypeORM `simple-json`),
 * not `jsonb`. Read and written here as an object; SQL that needs JSON
 * operators must cast: `data::jsonb`.
 */
const jsonText = customType<{ data: Record<string, unknown>; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as Record<string, unknown>,
});

/**
 * Mirror of the API's `sync_records` table (DDL: API migrations
 * `InitialSchema` + `SyncServerCursor`). There is **no foreign key** to
 * `users`: account deletion removes the rows explicitly.
 */
export const syncRecordsTable = pgTable(
  "sync_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("userId").notNull(),
    entity: varchar("entity", { length: 64 }).notNull(),
    recordId: varchar("recordId", { length: 128 }).notNull(),
    data: jsonText("data").notNull(),
    /** The editing device's clock (last-write-wins). Not a server time. */
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull(),
    deletedAt: timestamp("deletedAt", { mode: "date" }),
    /**
     * When the server last wrote the row: the pull cursor. A database trigger
     * sets it on every insert and content update, so never write it from here.
     */
    serverUpdatedAt: timestamp("serverUpdatedAt", {
      mode: "date",
      precision: 3,
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // A UNIQUE constraint in the DDL (`UQ_sync_records_user_entity_record`).
    uniqueIndex("UQ_sync_records_user_entity_record").on(
      table.userId,
      table.entity,
      table.recordId,
    ),
    index("IDX_sync_records_user_serverUpdatedAt").on(
      table.userId,
      table.serverUpdatedAt,
      table.id,
    ),
  ],
);

export type SyncRecord = typeof syncRecordsTable.$inferSelect;
