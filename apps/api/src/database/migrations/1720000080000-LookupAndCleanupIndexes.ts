import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Indexes for hot lookups and the per-minute push cleanup (2026-12-21).
 * Additive only: the previous API build is unaffected.
 *
 * - `content_report_attachments("reportId")`: the FK had no index, so the
 *   report detail / list attachment counts and the `ON DELETE CASCADE` from
 *   `content_reports` (account deletion) scanned the whole table.
 * - `surface_push_jobs("status", "updatedAt")`: `deleteOldJobs` (every surface
 *   cron tick) filters finished jobs by `updatedAt`; the due index
 *   `("status", "executeAt")` made it walk every delivered row in retention.
 * - `surface_push_registrations("status", "expiresAt")` / `("status",
 *   "updatedAt")`: `expireRegistrations` and `deleteOldInactiveRegistrations`
 *   (every tick) scanned the table.
 *
 * Built `CONCURRENTLY` so no write lock is held while the job tables are busy.
 * That cannot run inside a transaction, and the TypeORM CLI wraps all
 * migrations in one by default (per-migration `transaction = false` is refused
 * in that mode), so — like `SyncServerCursor` — `up` commits it first and opens
 * a new one at the end; a no-op under `--transaction none`. Every statement is
 * idempotent: an interrupted build leaves an INVALID index that `IF NOT EXISTS`
 * would keep, so it is dropped first and the migration can simply be re-run.
 *
 * SQLite test runs use `synchronize` (the entities declare the same indexes)
 * and never execute this migration.
 */
export class LookupAndCleanupIndexes1720000080000 implements MigrationInterface {
  name = "LookupAndCleanupIndexes1720000080000";

  static readonly INDEXES: readonly { name: string; table: string; columns: string }[] = [
    {
      name: "content_report_attachments_reportId_idx",
      table: "content_report_attachments",
      columns: `"reportId"`,
    },
    {
      name: "surface_push_jobs_status_updated_idx",
      table: "surface_push_jobs",
      columns: `"status", "updatedAt"`,
    },
    {
      name: "surface_push_registrations_status_expires_idx",
      table: "surface_push_registrations",
      columns: `"status", "expiresAt"`,
    },
    {
      name: "surface_push_registrations_status_updated_idx",
      table: "surface_push_registrations",
      columns: `"status", "updatedAt"`,
    },
  ];

  async up(queryRunner: QueryRunner): Promise<void> {
    const wasInTransaction = queryRunner.isTransactionActive;
    if (wasInTransaction) await queryRunner.commitTransaction();
    try {
      for (const index of LookupAndCleanupIndexes1720000080000.INDEXES) {
        const invalid = (await queryRunner.query(
          `SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
            WHERE c.relname = $1 AND NOT i.indisvalid`,
          [index.name],
        )) as unknown[];
        if (invalid?.length) {
          await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${index.name}"`);
        }
        await queryRunner.query(
          `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${index.name}"
             ON "${index.table}" (${index.columns})`,
        );
      }
    } finally {
      if (wasInTransaction) await queryRunner.startTransaction();
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const index of [...LookupAndCleanupIndexes1720000080000.INDEXES].reverse()) {
      await queryRunner.query(`DROP INDEX IF EXISTS "${index.name}"`);
    }
  }
}
