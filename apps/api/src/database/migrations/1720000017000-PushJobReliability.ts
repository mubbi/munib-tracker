import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Push delivery + background-job reliability (2026-11-30). Additive only: every
 * new column is nullable, so the previous API build keeps working against the
 * migrated schema.
 *
 * - JOB-4: `nextAttemptAt` on both job tables (exponential backoff; the cron
 *   query skips a job until then).
 * - JOB-6: Expo ticket ids on delivered surface jobs and on `push_tokens`
 *   (circle / digest pushes), checked against Expo receipts by the surface
 *   cron, with partial indexes so the check only scans unchecked rows.
 * - DB-4 / API-SEC-4: one `push_tokens` row per token. Older duplicates of a
 *   token (same device registered by several accounts or rows) are deleted
 *   first, keeping the most recently updated row — the account that registered
 *   it last, which matches the documented "a token re-registers to the current
 *   account" rule. The table is locked against writes for that step so no new
 *   duplicate can slip in before the unique index exists. Uniqueness is on
 *   `md5("token")` (Web Push subscription JSON can exceed the btree entry
 *   limit); a hash index serves the `token = …` / `token IN (…)` lookups.
 *   `down` drops the constraint but cannot restore deleted duplicates.
 * - DB-4: `auth_sessions("userId")` for logout-all / account deletion.
 * - API-SEC-10: guest device ids in `push_tokens` / `surface_push_registrations`
 *   are replaced by their SHA-256 hex (see `HASH_DEVICE_IDS`). Not reversible:
 *   `down` leaves the hashes in place (the API matches them either way).
 *
 * Plain (non-CONCURRENTLY) index builds: `migration:run` uses TypeORM's
 * single-transaction mode, which forbids per-migration `transaction = false`.
 * Both tables are small; each build holds a write lock for well under a
 * second at current sizes.
 *
 * SQLite test runs use `synchronize` and never execute this migration.
 */
export class PushJobReliability1720000017000 implements MigrationInterface {
  name = "PushJobReliability1720000017000";

  static readonly DEDUPE_PUSH_TOKENS = `DELETE FROM "push_tokens" AS "older"
      USING "push_tokens" AS "newer"
      WHERE "older"."token" = "newer"."token"
        AND "older"."id" <> "newer"."id"
        AND ("older"."updatedAt" < "newer"."updatedAt"
          OR ("older"."updatedAt" = "newer"."updatedAt" AND "older"."id" < "newer"."id"))`;

  /**
   * API-SEC-10 follow-through: the guest device id is a bearer credential, so
   * `push_tokens."deviceId"` and `surface_push_registrations."deviceId"` keep
   * only its SHA-256 hex (same as `users."deviceIdHash"`, `hashDeviceId` in
   * auth). Rows already holding a 64-hex value are left alone so a re-run never
   * double-hashes; the API still matches a leftover plaintext row and upgrades
   * it. `(userId, deviceId)` stays unique because the hash is injective.
   */
  static readonly HASH_DEVICE_IDS = ["push_tokens", "surface_push_registrations"].map(
    (table) => `UPDATE "${table}"
       SET "deviceId" = encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')
     WHERE "deviceId" IS NOT NULL
       AND "deviceId" !~ '^[0-9a-f]{64}$'`,
  );

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const sql of PushJobReliability1720000017000.HASH_DEVICE_IDS) {
      await queryRunner.query(sql);
    }

    await queryRunner.query(
      `ALTER TABLE "live_activity_push_jobs" ADD COLUMN "nextAttemptAt" TIMESTAMP`,
    );
    await queryRunner.query(`
      ALTER TABLE "surface_push_jobs"
        ADD COLUMN "nextAttemptAt" TIMESTAMP,
        ADD COLUMN "expoTicketId" varchar(64)
    `);
    await queryRunner.query(
      `CREATE INDEX "surface_push_jobs_expo_ticket_idx" ON "surface_push_jobs" ("deliveredAt")
        WHERE "expoTicketId" IS NOT NULL`,
    );

    await queryRunner.query(`
      ALTER TABLE "push_tokens"
        ADD COLUMN "expoTicketId" varchar(64),
        ADD COLUMN "expoTicketAt" TIMESTAMP
    `);
    await queryRunner.query(
      `CREATE INDEX "push_tokens_expo_ticket_idx" ON "push_tokens" ("expoTicketAt")
        WHERE "expoTicketId" IS NOT NULL`,
    );

    // Block concurrent registrations (reads still work) until the unique index
    // exists; released at commit.
    await queryRunner.query(`LOCK TABLE "push_tokens" IN SHARE ROW EXCLUSIVE MODE`);
    await queryRunner.query(PushJobReliability1720000017000.DEDUPE_PUSH_TOKENS);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "push_tokens_token_unique" ON "push_tokens" (md5("token"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "push_tokens_token_lookup_idx" ON "push_tokens" USING hash ("token")`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_auth_sessions_userId" ON "auth_sessions" ("userId")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_auth_sessions_userId"`);
    await queryRunner.query(`DROP INDEX "push_tokens_token_lookup_idx"`);
    await queryRunner.query(`DROP INDEX "push_tokens_token_unique"`);
    await queryRunner.query(`DROP INDEX "push_tokens_expo_ticket_idx"`);
    await queryRunner.query(`
      ALTER TABLE "push_tokens"
        DROP COLUMN "expoTicketAt",
        DROP COLUMN "expoTicketId"
    `);
    await queryRunner.query(`DROP INDEX "surface_push_jobs_expo_ticket_idx"`);
    await queryRunner.query(`
      ALTER TABLE "surface_push_jobs"
        DROP COLUMN "expoTicketId",
        DROP COLUMN "nextAttemptAt"
    `);
    await queryRunner.query(`ALTER TABLE "live_activity_push_jobs" DROP COLUMN "nextAttemptAt"`);
  }
}
