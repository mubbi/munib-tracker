import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Family digest push receipts (2026-11-30).
 *
 * Additive only: a nullable `in_app_notifications."pushedAt"`. The weekly
 * family digest stamps it once the OS push for that inbox row went out; a pass
 * killed between the insert and the push leaves it NULL, and a later pass
 * pushes those rows (bounded to recent ones) and stamps them, so a digest push
 * is neither lost nor repeated across restarts and instances. Every other row
 * (admin broadcasts, circle events) leaves it NULL — nothing reads it there.
 * No backfill: existing digest rows are older than the retry window anyway.
 *
 * The partial index covers only the rows the retry query scans (unpushed
 * digest rows), so broadcast rows never bloat it.
 *
 * SQLite test runs use `synchronize` and never execute this migration.
 */
export class InAppNotificationPushedAt1720000025000 implements MigrationInterface {
  name = "InAppNotificationPushedAt1720000025000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "in_app_notifications" ADD COLUMN "pushedAt" TIMESTAMP`);
    await queryRunner.query(
      `CREATE INDEX "in_app_notifications_digest_unpushed_idx"
         ON "in_app_notifications" ("createdAt")
         WHERE "pushedAt" IS NULL AND "dedupeKey" LIKE 'circle:digest:%'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "in_app_notifications_digest_unpushed_idx"`);
    await queryRunner.query(`ALTER TABLE "in_app_notifications" DROP COLUMN "pushedAt"`);
  }
}
