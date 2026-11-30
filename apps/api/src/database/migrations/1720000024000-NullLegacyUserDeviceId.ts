import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Erases the legacy plaintext guest device id (owner decision 2026-11-30:
 * "null it now, drop later"; API-SEC-10).
 *
 * `users."deviceId"` is a bearer credential for the guest account. Since
 * `AuthHardening1720000016000` the API stores and looks up only its SHA-256
 * (`users."deviceIdHash"`); the plaintext column was kept for one release so a
 * rollback could still resume guests. This migration:
 *
 * 1. backfills `deviceIdHash` for any row that still lacks one (written by a
 *    pre-hash build while that release rolled out),
 * 2. refuses to continue if any row would lose its only lookup key - a
 *    plaintext id with no hash, or a hash that does not match it,
 * 3. sets `deviceId = NULL` on every row.
 *
 * The column itself stays (nullable, never read or written by the API) so a
 * rollback to the previous, hash-aware build keeps working: that build looks
 * up by `deviceIdHash` first. A build older than `AuthHardening` would not
 * find existing guests after this.
 *
 * Follow-up (later release): `ALTER TABLE "users" DROP COLUMN "deviceId"` and
 * remove the column from `UserEntity` and the `packages/db` mirror.
 *
 * Irreversible by design: the plaintext is gone. `sha256(bytea)` needs
 * PostgreSQL 11+. SQLite test runs use `synchronize` and never execute this.
 */
export class NullLegacyUserDeviceId1720000024000 implements MigrationInterface {
  name = "NullLegacyUserDeviceId1720000024000";

  /** Same hashing as `AuthHardening1720000016000.BACKFILL` / `hashDeviceId`. */
  static readonly BACKFILL = `UPDATE "users"
       SET "deviceIdHash" = encode(sha256(convert_to("deviceId", 'UTF8')), 'hex')
     WHERE "deviceId" IS NOT NULL
       AND "deviceIdHash" IS NULL`;

  /** Rows whose plaintext id is not (yet) represented by its hash. */
  static readonly COUNT_UNHASHED = `SELECT count(*)::int AS "count"
      FROM "users"
     WHERE "deviceId" IS NOT NULL
       AND ("deviceIdHash" IS NULL
         OR "deviceIdHash" <> encode(sha256(convert_to("deviceId", 'UTF8')), 'hex'))`;

  static readonly ERASE = `UPDATE "users" SET "deviceId" = NULL WHERE "deviceId" IS NOT NULL`;

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(NullLegacyUserDeviceId1720000024000.BACKFILL);

    const rows = (await queryRunner.query(NullLegacyUserDeviceId1720000024000.COUNT_UNHASHED)) as
      | Array<{ count: number | string }>
      | undefined;
    const unhashed = Number(rows?.[0]?.count ?? 0);
    if (unhashed > 0) {
      // Count only - never the ids. Erasing now would strand these guests.
      throw new Error(
        `NullLegacyUserDeviceId: ${unhashed} users row(s) have a deviceId that deviceIdHash does not match; refusing to erase the plaintext.`,
      );
    }

    await queryRunner.query(NullLegacyUserDeviceId1720000024000.ERASE);
  }

  async down(): Promise<void> {
    // Nothing to restore: the plaintext device ids are intentionally gone.
  }
}
