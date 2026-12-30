import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Fire TV (`fire-tv`) gets its own update-policy row, apart from Android TV: it ships
 * through the Amazon Appstore with its own marketing version (EXPO_FIREOS_APP_VERSION),
 * so a Play release must never prompt or block a build Amazon has not published yet.
 *
 * Seeded at 1.0.0 (no prompt for any Fire TV build). An existing row is left untouched.
 */
export class AppVersionFireTv1720000085000 implements MigrationInterface {
  name = "AppVersionFireTv1720000085000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "app_versions" (
        "platform", "latestVersion", "minSoftVersion", "minHardVersion", "message", "storeUrl"
      ) VALUES
        ('fire-tv', '1.0.0', '1.0.0', '1.0.0', NULL, NULL)
      ON CONFLICT ("platform") DO NOTHING
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "app_versions" WHERE "platform" = 'fire-tv'`);
  }
}
