import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Circle ownership transfer (2026-11-30).
 *
 * Additive only: one new table. A row is an offer from the owner to one adult
 * member; it is kept after it is answered as the durable record of the offer
 * and of the acceptance (who / when) — for a family circle that acceptance is
 * the new owner's consent step for parent-level access to the children's data.
 * At most one `pending` offer per circle (partial unique index); expiry is
 * applied lazily by the API (no cron). Rows go with the circle (cascade) and
 * are deleted when either party deletes their account. RLS forced like every
 * other table (privileged DB role only).
 */
export class CircleOwnershipTransfers1720000023000 implements MigrationInterface {
  name = "CircleOwnershipTransfers1720000023000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "circle_ownership_transfers" (
        "id" uuid NOT NULL PRIMARY KEY,
        "circleId" uuid NOT NULL REFERENCES "circles"("id") ON DELETE CASCADE,
        "fromMemberId" uuid NOT NULL,
        "toMemberId" uuid NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "expiresAt" TIMESTAMP NOT NULL,
        "respondedAt" TIMESTAMP
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "circle_ownership_transfers_pending_unique"
         ON "circle_ownership_transfers" ("circleId") WHERE "status" = 'pending'`,
    );
    await queryRunner.query(
      `CREATE INDEX "circle_ownership_transfers_circle_idx"
         ON "circle_ownership_transfers" ("circleId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "circle_ownership_transfers_to_idx" ON "circle_ownership_transfers" ("toMemberId")`,
    );
    await queryRunner.query(
      `CREATE INDEX "circle_ownership_transfers_from_idx" ON "circle_ownership_transfers" ("fromMemberId")`,
    );
    await queryRunner.query(`ALTER TABLE "circle_ownership_transfers" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "circle_ownership_transfers" FORCE ROW LEVEL SECURITY`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "circle_ownership_transfers"`);
  }
}
