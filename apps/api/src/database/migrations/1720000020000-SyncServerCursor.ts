import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Cloud-sync change cursor (audit DB-1, 2026-11-30).
 *
 * `sync_records."updatedAt"` is the editing device's clock (last-write-wins).
 * Pull used it as its cursor, so a record pushed after another device's last
 * pull, but edited before it, never reached that device. This adds
 * `"serverUpdatedAt"`: when the row was last written on the server.
 *
 * - **Stamped by a trigger** (`clock_timestamp()`), on every INSERT and on
 *   every UPDATE that sets `data` / `updatedAt` / `deletedAt`. So it is right
 *   for every writer: the previous API build while this deploy rolls out (or
 *   after a rollback), "Reset app data", and future data migrations.
 * - **`timestamptz(3)`**: an instant, whatever the session time zone, in the
 *   millisecond precision a JS `Date` round-trips (the paged-pull cursor
 *   compares it for equality).
 * - **Backfill = `updatedAt`** (read as UTC, which is what the API writes, and
 *   never later than now). Pull used to compare `updatedAt` with the client's
 *   cursor, so every existing cursor selects exactly the rows it did before:
 *   no device re-downloads its account, and nothing that was deliverable is
 *   hidden. Stamping old rows with "now" instead would have healed rows that
 *   devices already missed, but as one unpaged full pull per device, which a
 *   large account cannot fit in a single response on older builds. Current
 *   builds heal with a one-time paged full pull (`SyncMetadata.pullVersion`).
 * - **Index** `("userId", "serverUpdatedAt", "id")` for the pull filter and its
 *   keyset order.
 *
 * ## Safe on a large table
 *
 * Nothing here holds a table lock while it scans or rewrites rows, which needs
 * statements outside a transaction (`CREATE INDEX CONCURRENTLY`, and a batched
 * backfill that commits as it goes). The TypeORM CLI wraps all migrations in
 * one transaction by default, so `up` commits it first and opens a new one at
 * the end; it is a no-op under `--transaction none`. Every step is idempotent,
 * so a failed run can simply be run again.
 *
 * 1. `ADD COLUMN` (nullable, no default) and `SET DEFAULT now()`: catalog-only,
 *    an instant `ACCESS EXCLUSIVE`. `lock_timeout` makes the migration fail
 *    fast instead of queueing every sync request behind a long-running query.
 * 2. Trigger: from here on every write is stamped, old API build included.
 * 3. Backfill in primary-key ranges of `BATCH_SIZE`, one short transaction
 *    each: row locks on one batch at a time, never a table lock. It writes one
 *    new row version per row (expect the table to roughly double until
 *    autovacuum catches up). It sets only `"serverUpdatedAt"`, so the trigger
 *    does not fire and concurrently written rows (already stamped) are skipped.
 * 4. `NOT NULL` through a validated `CHECK`: the validation scan takes only
 *    `SHARE UPDATE EXCLUSIVE` (reads and writes continue), and `SET NOT NULL`
 *    then needs no scan of its own.
 * 5. `CREATE INDEX CONCURRENTLY`, after the backfill so the backfill does not
 *    maintain it. An invalid index left by an interrupted build is dropped first.
 *
 * SQLite test runs use `synchronize` and never execute this migration; there
 * the entity's `@UpdateDateColumn` does the stamping.
 */
export class SyncServerCursor1720000020000 implements MigrationInterface {
  name = "SyncServerCursor1720000020000";

  static readonly BATCH_SIZE = 5000;
  static readonly INDEX = "IDX_sync_records_user_serverUpdatedAt";
  static readonly TRIGGER = "sync_records_stamp_server_updated_at";

  static readonly CREATE_FUNCTION = `
    CREATE OR REPLACE FUNCTION "${SyncServerCursor1720000020000.TRIGGER}"() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ''
    AS $$
    BEGIN
      NEW."serverUpdatedAt" := pg_catalog.clock_timestamp();
      RETURN NEW;
    END
    $$`;

  static readonly CREATE_TRIGGER = `
    CREATE TRIGGER "${SyncServerCursor1720000020000.TRIGGER}"
      BEFORE INSERT OR UPDATE OF "data", "updatedAt", "deletedAt" ON "sync_records"
      FOR EACH ROW EXECUTE FUNCTION "${SyncServerCursor1720000020000.TRIGGER}"()`;

  /** `$1` exclusive lower bound, `$2` inclusive upper bound of the id range. */
  static readonly BACKFILL = `
    UPDATE "sync_records"
       SET "serverUpdatedAt" = LEAST("updatedAt" AT TIME ZONE 'UTC', now())
     WHERE "id" > $1 AND "id" <= $2
       AND "serverUpdatedAt" IS NULL`;

  static readonly CREATE_INDEX = `
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "${SyncServerCursor1720000020000.INDEX}"
      ON "sync_records" ("userId", "serverUpdatedAt", "id")`;

  async up(queryRunner: QueryRunner): Promise<void> {
    const self = SyncServerCursor1720000020000;
    const wasInTransaction = queryRunner.isTransactionActive;
    if (wasInTransaction) await queryRunner.commitTransaction();
    try {
      await queryRunner.query(`SET lock_timeout = '5s'`);
      await queryRunner.query(
        `ALTER TABLE "sync_records"
           ADD COLUMN IF NOT EXISTS "serverUpdatedAt" TIMESTAMP(3) WITH TIME ZONE`,
      );
      await queryRunner.query(
        `ALTER TABLE "sync_records" ALTER COLUMN "serverUpdatedAt" SET DEFAULT now()`,
      );
      await queryRunner.query(self.CREATE_FUNCTION);
      await queryRunner.query(`DROP TRIGGER IF EXISTS "${self.TRIGGER}" ON "sync_records"`);
      await queryRunner.query(self.CREATE_TRIGGER);
      await queryRunner.query(`RESET lock_timeout`);

      await this.backfill(queryRunner);

      await queryRunner.query(`SET lock_timeout = '5s'`);
      await queryRunner.query(
        `ALTER TABLE "sync_records" DROP CONSTRAINT IF EXISTS "CHK_sync_records_serverUpdatedAt"`,
      );
      await queryRunner.query(
        `ALTER TABLE "sync_records"
           ADD CONSTRAINT "CHK_sync_records_serverUpdatedAt"
           CHECK ("serverUpdatedAt" IS NOT NULL) NOT VALID`,
      );
      await queryRunner.query(`RESET lock_timeout`);
      await queryRunner.query(
        `ALTER TABLE "sync_records" VALIDATE CONSTRAINT "CHK_sync_records_serverUpdatedAt"`,
      );
      await queryRunner.query(`SET lock_timeout = '5s'`);
      await queryRunner.query(
        `ALTER TABLE "sync_records" ALTER COLUMN "serverUpdatedAt" SET NOT NULL`,
      );
      await queryRunner.query(
        `ALTER TABLE "sync_records" DROP CONSTRAINT "CHK_sync_records_serverUpdatedAt"`,
      );
      await queryRunner.query(`RESET lock_timeout`);

      // An interrupted concurrent build leaves an INVALID index that
      // `IF NOT EXISTS` would silently keep.
      const invalid = (await queryRunner.query(
        `SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname = $1 AND NOT i.indisvalid`,
        [self.INDEX],
      )) as unknown[];
      if (invalid?.length) {
        await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "${self.INDEX}"`);
      }
      await queryRunner.query(self.CREATE_INDEX);
    } finally {
      await queryRunner.query(`RESET lock_timeout`).catch(() => undefined);
      if (wasInTransaction) await queryRunner.startTransaction();
    }
  }

  /** Walks the primary key so each batch is one index range, never a table scan. */
  private async backfill(queryRunner: QueryRunner): Promise<void> {
    const self = SyncServerCursor1720000020000;
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const batch = (await queryRunner.query(
        `SELECT "id" FROM "sync_records" WHERE "id" > $1 ORDER BY "id" LIMIT ${self.BATCH_SIZE}`,
        [after],
      )) as { id: string }[];
      const last = batch?.at(-1)?.id;
      if (!last) return;
      await queryRunner.query(self.BACKFILL, [after, last]);
      after = last;
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const self = SyncServerCursor1720000020000;
    await queryRunner.query(`DROP INDEX IF EXISTS "${self.INDEX}"`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "${self.TRIGGER}" ON "sync_records"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "${self.TRIGGER}"()`);
    await queryRunner.query(`ALTER TABLE "sync_records" DROP COLUMN IF EXISTS "serverUpdatedAt"`);
  }
}
