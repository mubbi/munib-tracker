import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Admin ops follow-ups (2026-12-22, DECISIONS D81–D86). Additive only.
 *
 * - `auth_sessions."appVersion"` / `"appPlatform"` / `"lastSeenAt"`: the client's
 *   X-App-Version / X-App-Platform, stamped when a session is issued or its
 *   refresh token rotates (D82), so admin can see the installed versions of
 *   active devices before raising a minimum version. No backfill: existing
 *   sessions fill in on their next refresh (access tokens live 15 min).
 * - `app_feedback."status"` / `"adminNotes"` / `"triagedAt"`: triage workflow
 *   (D83). Existing rows start as `new` — truthful; the admin attention badge
 *   only counts recent low-star feedback, so old rows don't flood it.
 * - `content_reports."adminReply"` / `"repliedAt"`: a reply the reporter sees in
 *   their inbox and on My reports (D84).
 * - `in_app_notifications_createdAt_idx`: the inbox retention sweep (D81) deletes
 *   by `createdAt`; only a partial digest index existed.
 * - `app_remote_config`: kill switches + in-app banner served by
 *   `GET /api/v1/remote-config` and edited in admin (D85). One row per key.
 *
 * SQLite test runs use `synchronize` and never execute this migration.
 */
export class AdminOpsFollowUps1720000082000 implements MigrationInterface {
  name = "AdminOpsFollowUps1720000082000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auth_sessions" ADD COLUMN "appVersion" varchar(32), ADD COLUMN "appPlatform" varchar(16), ADD COLUMN "lastSeenAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_feedback" ADD COLUMN "status" varchar(16) NOT NULL DEFAULT 'new', ADD COLUMN "adminNotes" text, ADD COLUMN "triagedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `CREATE INDEX "app_feedback_status_createdAt_idx" ON "app_feedback" ("status", "createdAt")`,
    );
    await queryRunner.query(
      `ALTER TABLE "content_reports" ADD COLUMN "adminReply" text, ADD COLUMN "repliedAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `CREATE INDEX "in_app_notifications_createdAt_idx" ON "in_app_notifications" ("createdAt")`,
    );
    await queryRunner.query(
      `CREATE TABLE "app_remote_config" ("key" varchar(64) PRIMARY KEY, "value" jsonb NOT NULL, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedByEmail" varchar(320))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "app_remote_config"`);
    await queryRunner.query(`DROP INDEX "in_app_notifications_createdAt_idx"`);
    await queryRunner.query(
      `ALTER TABLE "content_reports" DROP COLUMN "repliedAt", DROP COLUMN "adminReply"`,
    );
    await queryRunner.query(`DROP INDEX "app_feedback_status_createdAt_idx"`);
    await queryRunner.query(
      `ALTER TABLE "app_feedback" DROP COLUMN "triagedAt", DROP COLUMN "adminNotes", DROP COLUMN "status"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auth_sessions" DROP COLUMN "lastSeenAt", DROP COLUMN "appPlatform", DROP COLUMN "appVersion"`,
    );
  }
}
