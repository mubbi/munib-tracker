import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Per-user local-time admin broadcasts (2026-11-30): delivery claims.
 *
 * A `user_local` broadcast now reaches each user when the scheduled wall-clock
 * time arrives in their own zone (`push_tokens."timeZone"`, migration
 * 1720000021000), so it is delivered zone by zone over ~26 hours instead of in
 * one ascending pass over user ids. The admin console claims each user here
 * before delivering (`INSERT … ON CONFLICT DO NOTHING RETURNING`) and only
 * delivers the rows it inserted: at most one push per user per broadcast, for
 * push-only broadcasts too (they write no inbox rows to dedupe on), and even if
 * a user's zone changes mid-broadcast.
 *
 * Additive only: one new table, written by the admin console (Drizzle mirror:
 * `adminBroadcastDeliveriesTable` in packages/db); the API never reads it. RLS
 * forced like every other table (privileged DB role only).
 */
export class AdminBroadcastDeliveries1720000022000 implements MigrationInterface {
  name = "AdminBroadcastDeliveries1720000022000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "admin_broadcast_deliveries" (
        "broadcast_id" integer NOT NULL REFERENCES "admin_broadcasts"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "delivered_at" TIMESTAMP NOT NULL DEFAULT now(),
        PRIMARY KEY ("broadcast_id", "user_id")
      )
    `);
    await queryRunner.query(`ALTER TABLE "admin_broadcast_deliveries" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "admin_broadcast_deliveries" FORCE ROW LEVEL SECURITY`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_broadcast_deliveries"`);
  }
}
