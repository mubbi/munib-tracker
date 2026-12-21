import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Forces RLS on `app_remote_config` (created by `AdminOpsFollowUps1720000082000`)
 * like every other app table (`HardenSupabaseRls1720000007000`): deny-by-default,
 * no policies, so Supabase's Data API roles can never read or write the kill
 * switches. Nest (TypeORM) and admin (Drizzle) use the privileged role, which
 * bypasses RLS.
 *
 * The `munib_force_rls_on_create_table` event trigger may already have done this
 * where it could be installed; both statements are idempotent, so this migration
 * is safe either way and on databases that ran 1720000082000 before it existed.
 */
export class RemoteConfigRls1720000083000 implements MigrationInterface {
  name = "RemoteConfigRls1720000083000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "app_remote_config" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "app_remote_config" FORCE ROW LEVEL SECURITY`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "app_remote_config" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "app_remote_config" DISABLE ROW LEVEL SECURITY`);
  }
}
