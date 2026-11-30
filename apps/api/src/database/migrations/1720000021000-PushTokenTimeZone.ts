import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Per-user local-time admin broadcasts (2026-11-30): each push-token
 * registration carries the device's IANA time zone.
 *
 * Additive only: a nullable `push_tokens."timeZone"` varchar(64) (NULL for
 * older app builds, which keep working) and a plain btree for the admin
 * audience query that groups / filters by zone. No backfill — rows fill in as
 * devices re-register.
 *
 * SQLite test runs use `synchronize` and never execute this migration.
 */
export class PushTokenTimeZone1720000021000 implements MigrationInterface {
  name = "PushTokenTimeZone1720000021000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "push_tokens" ADD COLUMN "timeZone" varchar(64)`);
    await queryRunner.query(
      `CREATE INDEX "push_tokens_timeZone_idx" ON "push_tokens" ("timeZone")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "push_tokens_timeZone_idx"`);
    await queryRunner.query(`ALTER TABLE "push_tokens" DROP COLUMN "timeZone"`);
  }
}
