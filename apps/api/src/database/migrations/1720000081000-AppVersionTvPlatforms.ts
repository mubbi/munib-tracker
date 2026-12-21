import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Apple TV (`tvos`) and Android TV / Fire TV (`android-tv`) get their own update-policy
 * rows. TV builds carry their own marketing version (EXPO_TVOS_APP_VERSION /
 * EXPO_ANDROID_TV_APP_VERSION) and now send these platforms in X-App-Platform, so the
 * phone `ios` / `android` rows no longer gate them.
 *
 * Seeded at 1.0.0 (no prompt for any TV build) — ops raise them in the admin Versions
 * module once a TV release is live. Existing rows are left untouched.
 */
export class AppVersionTvPlatforms1720000081000 implements MigrationInterface {
  name = "AppVersionTvPlatforms1720000081000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "app_versions" (
        "platform", "latestVersion", "minSoftVersion", "minHardVersion", "message", "storeUrl"
      ) VALUES
        ('tvos', '1.0.0', '1.0.0', '1.0.0', NULL, NULL),
        ('android-tv', '1.0.0', '1.0.0', '1.0.0', NULL, NULL)
      ON CONFLICT ("platform") DO NOTHING
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "app_versions" WHERE "platform" IN ('tvos', 'android-tv')`,
    );
  }
}
