import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Public group khatms (D90, 2026-12-22).
 *
 * - `circles.visibility` (`private` | `public`, default `private`) and
 *   `circles.joinMode` (`instant` | `approval`, default `instant`). Every existing
 *   circle stays private. Only khatm groups may be public (CHECK).
 * - A partial index over public khatm groups keeps the browse query off the
 *   whole `circles` table.
 * - `circle_join_requests`: one row per "Ask to join" on an approval-mode public
 *   khatm. At most one `pending` request per (circle, requester) (partial unique
 *   index). Rows go with the circle (cascade); the requester's rows are deleted
 *   with their account and answered rows after `joinRequestRetentionDays`.
 *   RLS forced like every other table (privileged DB role only).
 */
export class PublicKhatms1720000084000 implements MigrationInterface {
  name = "PublicKhatms1720000084000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "circles" ADD COLUMN "visibility" varchar(8) NOT NULL DEFAULT 'private'`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" ADD COLUMN "joinMode" varchar(8) NOT NULL DEFAULT 'instant'`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" ADD CONSTRAINT "circles_visibility_check"
         CHECK ("visibility" IN ('private', 'public'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" ADD CONSTRAINT "circles_join_mode_check"
         CHECK ("joinMode" IN ('instant', 'approval'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" ADD CONSTRAINT "circles_public_khatm_only_check"
         CHECK ("visibility" = 'private' OR "type" = 'khatm_group')`,
    );
    await queryRunner.query(
      `CREATE INDEX "circles_public_khatm_idx" ON "circles" ("updatedAt")
         WHERE "visibility" = 'public' AND "type" = 'khatm_group' AND "deletedAt" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "circle_join_requests" (
        "id" uuid NOT NULL PRIMARY KEY,
        "circleId" uuid NOT NULL REFERENCES "circles"("id") ON DELETE CASCADE,
        "requesterId" uuid NOT NULL,
        "displayName" varchar(32),
        "status" varchar(10) NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "decidedAt" TIMESTAMP,
        CONSTRAINT "circle_join_requests_status_check"
          CHECK ("status" IN ('pending', 'accepted', 'declined', 'cancelled'))
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "circle_join_requests_pending_unique"
         ON "circle_join_requests" ("circleId", "requesterId") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "circle_join_requests_circle_idx"
         ON "circle_join_requests" ("circleId", "status", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "circle_join_requests_requester_idx"
         ON "circle_join_requests" ("requesterId", "status")`,
    );
    await queryRunner.query(`ALTER TABLE "circle_join_requests" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "circle_join_requests" FORCE ROW LEVEL SECURITY`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "circle_join_requests"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "circles_public_khatm_idx"`);
    await queryRunner.query(
      `ALTER TABLE "circles" DROP CONSTRAINT IF EXISTS "circles_public_khatm_only_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" DROP CONSTRAINT IF EXISTS "circles_join_mode_check"`,
    );
    await queryRunner.query(
      `ALTER TABLE "circles" DROP CONSTRAINT IF EXISTS "circles_visibility_check"`,
    );
    await queryRunner.query(`ALTER TABLE "circles" DROP COLUMN IF EXISTS "joinMode"`);
    await queryRunner.query(`ALTER TABLE "circles" DROP COLUMN IF EXISTS "visibility"`);
  }
}
