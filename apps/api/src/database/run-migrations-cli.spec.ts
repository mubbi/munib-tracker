import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The CLI wrapper of `scripts/run-migrations.mjs` (the decision itself is
 * covered by `run-migrations-guard.spec.ts`). The script is run as Vercel's
 * build runs it, with a fake `pnpm` first on PATH: it records its arguments
 * and exits with `FAKE_PNPM_EXIT`, so no real migration (or database) is ever
 * touched.
 */
const SCRIPT = resolve(__dirname, "../../scripts/run-migrations.mjs");

let binDir: string;

beforeAll(() => {
  binDir = mkdtempSync(join(tmpdir(), "fake-pnpm-"));
  // Windows: `shell: true` runs cmd.exe, which resolves `pnpm` to pnpm.cmd.
  writeFileSync(
    join(binDir, "pnpm.cmd"),
    '@echo off\r\necho %*> "%FAKE_PNPM_LOG%"\r\nexit /b %FAKE_PNPM_EXIT%\r\n',
  );
  // POSIX: /bin/sh resolves the extensionless script.
  const shim = join(binDir, "pnpm");
  writeFileSync(shim, '#!/bin/sh\necho "$@" > "$FAKE_PNPM_LOG"\nexit "$FAKE_PNPM_EXIT"\n');
  chmodSync(shim, 0o755);
});

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true });
});

function runScript(env: Record<string, string>, exitCode = 0) {
  const log = join(binDir, `calls-${Math.random().toString(36).slice(2)}.log`);
  const base: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A fresh decision every time: no inherited Vercel / opt-in flags.
    if (/^(path|vercel|vercel_env|run_migrations)$/i.test(key) || value === undefined) continue;
    base[key] = value;
  }
  const result = spawnSync(process.execPath, [SCRIPT], {
    env: {
      ...base,
      PATH: `${binDir}${delimiter}${process.env.PATH ?? process.env.Path ?? ""}`,
      FAKE_PNPM_LOG: log,
      FAKE_PNPM_EXIT: String(exitCode),
      ...env,
    },
    encoding: "utf8",
    timeout: 30_000,
  });
  const called = existsSync(log);
  return {
    status: result.status,
    stdout: result.stdout,
    pnpmArgs: called ? readFileSync(log, "utf8").trim() : null,
  };
}

describe("run-migrations CLI (DEPLOY-1)", () => {
  it("skips a Vercel preview build: says why, exits 0 and never starts pnpm", () => {
    const run = runScript({ VERCEL: "1", VERCEL_ENV: "preview" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(
      "[migrations] skipped: Vercel preview environment (set RUN_MIGRATIONS=1 to force)",
    );
    expect(run.pnpmArgs).toBeNull();
  });

  it("skips when RUN_MIGRATIONS turns it off, even on Vercel production", () => {
    const run = runScript({ VERCEL: "1", VERCEL_ENV: "production", RUN_MIGRATIONS: "off" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("[migrations] skipped: RUN_MIGRATIONS disabled");
    expect(run.pnpmArgs).toBeNull();
  });

  it("runs `pnpm migration:run` on Vercel production and exits with its status", () => {
    const run = runScript({ VERCEL: "1", VERCEL_ENV: "production" });
    expect(run.stdout).toContain("[migrations] running: Vercel production");
    expect(run.pnpmArgs).toBe("migration:run");
    expect(run.status).toBe(0);
  });

  it("propagates a failed migration's exit code so the build fails", () => {
    const run = runScript({ VERCEL: "1", VERCEL_ENV: "production" }, 3);
    expect(run.pnpmArgs).toBe("migration:run");
    expect(run.status).toBe(3);
  });

  it("runs outside Vercel (local / CI) and on an explicit preview opt-in", () => {
    const local = runScript({});
    expect(local.stdout).toContain("[migrations] running: not on Vercel");
    expect(local.pnpmArgs).toBe("migration:run");
    expect(local.status).toBe(0);

    const optIn = runScript({ VERCEL: "1", VERCEL_ENV: "preview", RUN_MIGRATIONS: "1" }, 2);
    expect(optIn.stdout).toContain("[migrations] running: RUN_MIGRATIONS opt-in");
    expect(optIn.status).toBe(2);
  });

  it("does nothing when imported (only the guard functions are exported)", async () => {
    const mod = await import("../../scripts/run-migrations.mjs");
    expect(Object.keys(mod).sort()).toEqual(["decideMigrations", "shouldRunMigrations"]);
  });
});
