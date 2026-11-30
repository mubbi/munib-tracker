import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Auth hardening (2026-11-30). Additive and nullable only, so the previous API
 * build keeps working against the migrated schema.
 *
 * - `users.deviceIdHash`: SHA-256 hex of the guest device id (a bearer
 *   credential for the guest account). Backfilled from the plaintext column,
 *   which is kept for now so a rollback still resumes existing guests.
 *   Follow-up migration: `UPDATE "users" SET "deviceId" = NULL`, then drop it.
 * - `auth_sessions.previousRefreshToken` / `rotatedAt` / `rotatedTokenSealed`:
 *   refresh-token reuse detection with a short retry grace window.
 *
 * `sha256(bytea)` is built in from PostgreSQL 11. SQLite test runs use
 * `synchronize` and never execute this migration.
 */
export class AuthHardening1720000016000 implements MigrationInterface {
  name = "AuthHardening1720000016000";

  static readonly BACKFILL = `UPDATE "users"
       SET "deviceIdHash" = encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')
     WHERE "deviceId" IS NOT NULL
       AND "deviceIdHash" IS NULL`;

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN "deviceIdHash" varchar(64)`);
    await queryRunner.query(AuthHardening1720000016000.BACKFILL);
    await queryRunner.query(
      `CREATE INDEX "IDX_users_deviceIdHash" ON "users" ("deviceIdHash")
        WHERE "deviceIdHash" IS NOT NULL`,
    );

    await queryRunner.query(`
      ALTER TABLE "auth_sessions"
        ADD COLUMN "previousRefreshToken" varchar(64),
        ADD COLUMN "rotatedAt" TIMESTAMP,
        ADD COLUMN "rotatedTokenSealed" varchar(255)
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_auth_sessions_previousRefreshToken"
          ON "auth_sessions" ("previousRefreshToken")
        WHERE "previousRefreshToken" IS NOT NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_auth_sessions_previousRefreshToken"`);
    await queryRunner.query(`
      ALTER TABLE "auth_sessions"
        DROP COLUMN "rotatedTokenSealed",
        DROP COLUMN "rotatedAt",
        DROP COLUMN "previousRefreshToken"
    `);
    await queryRunner.query(`DROP INDEX "IDX_users_deviceIdHash"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "deviceIdHash"`);
  }
}
