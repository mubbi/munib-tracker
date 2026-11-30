#!/usr/bin/env node
// Guarded TypeORM migration runner for the Vercel build (DEPLOY-1).
//
// A preview deployment must not migrate a production database that shares
// DATABASE_URL across Vercel environments. Decision order:
//   1. RUN_MIGRATIONS=1|true|yes|on  -> run (explicit opt-in, e.g. a preview with its own DB)
//   2. RUN_MIGRATIONS=0|false|no|off -> skip
//   3. On Vercel (VERCEL or VERCEL_ENV set) -> run only when VERCEL_ENV === "production"
//   4. Not on Vercel (local / CI)   -> run
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const FALSY = new Set(["0", "false", "no", "off"]);

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ run: boolean; reason: string }}
 */
export function decideMigrations(env) {
  const flag = env.RUN_MIGRATIONS?.trim().toLowerCase();
  if (flag && TRUTHY.has(flag)) {
    return { run: true, reason: "RUN_MIGRATIONS opt-in" };
  }
  if (flag && FALSY.has(flag)) {
    return { run: false, reason: "RUN_MIGRATIONS disabled" };
  }
  const onVercel = Boolean(env.VERCEL || env.VERCEL_ENV);
  if (!onVercel) {
    return { run: true, reason: "not on Vercel" };
  }
  if (env.VERCEL_ENV === "production") {
    return { run: true, reason: "Vercel production" };
  }
  return {
    run: false,
    reason: `Vercel ${env.VERCEL_ENV || "unknown"} environment (set RUN_MIGRATIONS=1 to force)`,
  };
}

/** @param {Record<string, string | undefined>} env */
export function shouldRunMigrations(env) {
  return decideMigrations(env).run;
}

function main() {
  const { run, reason } = decideMigrations(process.env);
  if (!run) {
    console.log(`[migrations] skipped: ${reason}`);
    return;
  }
  console.log(`[migrations] running: ${reason}`);
  const result = spawnSync("pnpm migration:run", { stdio: "inherit", shell: true });
  process.exit(result.status ?? 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
