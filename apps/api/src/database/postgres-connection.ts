import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DatabaseSslOption,
  hostRequiresDatabaseSsl,
  resolveDatabaseSsl,
} from "./database-ssl";

/** Discrete / URL-resolved Postgres fields for TypeORM. */
export type PostgresConnectionOptions = {
  /** When set, TypeORM should use `url` instead of discrete host fields. */
  url?: string;
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  ssl: DatabaseSslOption;
};

export type ResolvePostgresConnectionOptions = {
  /**
   * When true (TypeORM CLI migrations), prefer `DATABASE_MIGRATE_URL` and
   * upgrade transaction-pooler URLs (:6543 / pgbouncer) to session (:5432).
   */
  forMigrate?: boolean;
};

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

function parsePort(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envFlagTrue(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

function envFlagFalse(value: string | undefined): boolean {
  return value === "false" || value === "0";
}

function normalizePgUrl(url: string): string {
  return url.replace(/^postgres:\/\//i, "postgresql://");
}

function restorePgScheme(normalizedUrl: string, originalUrl: string): string {
  if (/^postgres:\/\//i.test(originalUrl)) {
    return normalizedUrl.replace(/^postgresql:/i, "postgres:");
  }
  return normalizedUrl;
}

/** Strip dashboard `supa*` artifacts and `sslmode` (pg v2 maps require→verify-full). */
export function sanitizeDatabaseUrl(url: string, options?: { stripSslMode?: boolean }): string {
  try {
    const parsed = new URL(normalizePgUrl(url));
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.startsWith("supa") || (options?.stripSslMode && key === "sslmode")) {
        parsed.searchParams.delete(key);
      }
    }
    return restorePgScheme(parsed.toString(), url);
  } catch {
    return url;
  }
}

export function isTransactionPoolerUrl(url: string): boolean {
  try {
    const parsed = new URL(normalizePgUrl(url));
    return parsed.port === "6543" || parsed.searchParams.get("pgbouncer") === "true";
  } catch {
    return false;
  }
}

export function toSessionPoolerUrl(url: string): string {
  const parsed = new URL(normalizePgUrl(url));
  if (parsed.port === "6543") parsed.port = "5432";
  parsed.searchParams.delete("pgbouncer");
  return restorePgScheme(parsed.toString(), url);
}

/**
 * Parse a `postgres://` / `postgresql://` URI into discrete connection fields.
 */
export function parseDatabaseUrl(
  databaseUrl: string,
): Omit<PostgresConnectionOptions, "ssl" | "url"> {
  const sanitized = sanitizeDatabaseUrl(databaseUrl.trim());
  const normalized = normalizePgUrl(sanitized);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(
      `DATABASE_URL is not a valid Postgres URI. Expected postgresql://user:pass@host:port/db (got a malformed value).`,
    );
  }

  if (parsed.protocol !== "postgresql:") {
    throw new Error(
      `DATABASE_URL must use the postgres/postgresql scheme (got "${parsed.protocol.replace(/:$/, "")}").`,
    );
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\//, "")).trim();
  if (!parsed.hostname || !database) {
    throw new Error(
      "DATABASE_URL must include a host and database name (e.g. …@pooler.supabase.com:5432/postgres).",
    );
  }

  return {
    host: parsed.hostname,
    port: parsePort(parsed.port, 5432),
    username: decodeURIComponent(parsed.username || "postgres"),
    password: decodeURIComponent(parsed.password || ""),
    database,
  };
}

/**
 * Load apps/api/.env into process.env when keys are unset (TypeORM CLI does not
 * boot Nest ConfigModule). Skipped on Vercel where project env is injected.
 */
export function loadLocalApiEnvFile(env: NodeJS.ProcessEnv = process.env): void {
  if (env.VERCEL) return;

  try {
    // TypeORM CLI runs with cwd = apps/api (pnpm --filter api …).
    const envPath = join(process.cwd(), ".env");
    if (!existsSync(envPath)) return;
    for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (env[key] === undefined) {
        env[key] = value;
      }
    }
  } catch {
    // Ignore missing/unreadable .env — Vercel and CI supply env explicitly.
  }
}

function pickDatabaseUrl(env: NodeJS.ProcessEnv, forMigrate: boolean): string | undefined {
  if (forMigrate) {
    const explicit = env.DATABASE_MIGRATE_URL?.trim();
    if (explicit) return sanitizeDatabaseUrl(explicit, { stripSslMode: true });
  }

  const runtime = env.DATABASE_URL?.trim();
  if (!runtime) return undefined;

  const sanitized = sanitizeDatabaseUrl(runtime, { stripSslMode: true });
  if (forMigrate && isTransactionPoolerUrl(sanitized)) {
    return toSessionPoolerUrl(sanitized);
  }
  return sanitized;
}

/**
 * Resolve Postgres options for TypeORM from `DATABASE_URL` (preferred, same as
 * admin/Expense Trail) or discrete `DATABASE_*` vars.
 */
export function resolvePostgresConnection(
  env: NodeJS.ProcessEnv = process.env,
  options: ResolvePostgresConnectionOptions = {},
): PostgresConnectionOptions {
  const forMigrate = options.forMigrate === true;
  const url = pickDatabaseUrl(env, forMigrate);
  const fromUrl = url ? parseDatabaseUrl(url) : null;

  const host = fromUrl?.host ?? env.DATABASE_HOST?.trim() ?? "localhost";
  const port = fromUrl?.port ?? parsePort(env.DATABASE_PORT, 5432);
  const username = fromUrl?.username ?? env.DATABASE_USER?.trim() ?? "postgres";
  const password = fromUrl?.password ?? env.DATABASE_PASSWORD ?? "postgres";
  const database = fromUrl?.database ?? env.DATABASE_NAME?.trim() ?? "munib_tracker";

  if (env.VERCEL && isLoopbackHost(host)) {
    throw new Error(
      "Postgres resolved to localhost during a Vercel build/deploy. " +
        "Set DATABASE_URL on the API Vercel project to the same Supabase Session pooler URI " +
        "as admin (Settings → Environment Variables → Production). " +
        "Name it DATABASE_URL (not POSTGRES_URL). See apps/api/.env.example.",
    );
  }

  const rawUrl = env.DATABASE_MIGRATE_URL?.trim() || env.DATABASE_URL?.trim();
  const sslEnabled =
    envFlagTrue(env.DATABASE_SSL) ||
    hostRequiresDatabaseSsl(host) ||
    (typeof rawUrl === "string" && /[?&]sslmode=(require|verify-full|verify-ca)\b/i.test(rawUrl));

  return {
    ...(url ? { url } : {}),
    host,
    port,
    username,
    password,
    database,
    ssl: resolveDatabaseSsl({
      enabled: sslEnabled,
      rejectUnauthorized: !envFlagFalse(env.DATABASE_SSL_REJECT_UNAUTHORIZED),
      ca: env.DATABASE_CA_CERT,
      host,
    }),
  };
}

/**
 * Startup options for node-pg / TypeORM.
 *
 * Prefer an explicit UTF-8 client encoding. Pair with a UTF-8 *database*
 * (`SHOW server_encoding` → UTF8); a WIN1252 database cannot store Arabic
 * regardless of client settings.
 */
export const POSTGRES_CLIENT_UTF8_OPTIONS = "-c client_encoding=UTF8";

/**
 * Fail fast when the connected Postgres database is not UTF-8.
 * Windows installs often default new DBs to WIN1252, which rejects Arabic in
 * content-report snapshots and other Unicode text.
 */
export async function assertPostgresUtf8Encoding(
  query: (sql: string) => Promise<Array<{ server_encoding?: string }>>,
): Promise<void> {
  const rows = await query("SHOW server_encoding");
  const encoding = rows[0]?.server_encoding?.toUpperCase();
  if (!encoding || encoding === "UTF8" || encoding === "UTF-8") {
    return;
  }

  throw new Error(
    `Postgres database encoding is ${encoding}, but Munib Tracker requires UTF8 ` +
      `(Arabic and other Unicode text). Recreate the database, e.g.\n` +
      `  CREATE DATABASE munib_tracker WITH ENCODING 'UTF8' TEMPLATE template0;\n` +
      `then run: pnpm --filter api migration:run`,
  );
}

/** node-pg pool + session settings for the Nest runtime (not the migration CLI). */
export type PostgresRuntimePoolOptions = {
  /** Max connections per instance (node-pg default is 10). */
  max: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
  /** Client-side backstop: node-pg rejects a query after this (0 / undefined = off). */
  query_timeout?: number;
  /** Startup `options`: UTF-8 client encoding + server-side `statement_timeout`. */
  options: string;
};

/** Defaults: small pool on serverless (every warm instance holds its own). */
export const DEFAULT_POOL_MAX_SERVERLESS = 3;
export const DEFAULT_POOL_MAX = 10;
export const DEFAULT_POOL_IDLE_TIMEOUT_MS = 10_000;
export const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 15_000;
/** Extra time the client waits beyond `statement_timeout` before giving up itself. */
const QUERY_TIMEOUT_GRACE_MS = 5_000;

function readIntEnv(
  raw: string | undefined,
  fallback: number,
  { min, max }: { min: number; max: number },
): number {
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/**
 * DB-2: runtime pool sizing and timeouts, configurable by env with
 * serverless-safe defaults.
 *
 * - `DATABASE_POOL_MAX` (1–50): connections per instance. Default 3 on Vercel
 *   (each warm function instance has its own pool; adhan-time QStash fan-out
 *   spins up many at once against the Supabase pooler's client cap), else 10.
 * - `DATABASE_POOL_IDLE_TIMEOUT_MS` (default 10 s): idle client release.
 * - `DATABASE_CONNECT_TIMEOUT_MS` (default 15 s): fail fast on unreachable DB.
 * - `DATABASE_STATEMENT_TIMEOUT_MS` (default 15 s, `0` = off): server-side
 *   `statement_timeout` sent as a startup option, plus a client-side
 *   `query_timeout` 5 s later as a backstop (also covers a pooler that ignores
 *   startup options), so a lock wait can't hold a function until Vercel kills
 *   it.
 *
 * Migrations use `toTypeOrmPostgresOptions` only and are never time-limited.
 */
export function resolvePostgresRuntimePoolOptions(
  env: NodeJS.ProcessEnv = process.env,
): PostgresRuntimePoolOptions {
  const max = readIntEnv(
    env.DATABASE_POOL_MAX,
    env.VERCEL ? DEFAULT_POOL_MAX_SERVERLESS : DEFAULT_POOL_MAX,
    { min: 1, max: 50 },
  );
  const idleTimeoutMillis = readIntEnv(
    env.DATABASE_POOL_IDLE_TIMEOUT_MS,
    DEFAULT_POOL_IDLE_TIMEOUT_MS,
    { min: 1_000, max: 600_000 },
  );
  const connectionTimeoutMillis = readIntEnv(
    env.DATABASE_CONNECT_TIMEOUT_MS,
    DEFAULT_CONNECT_TIMEOUT_MS,
    { min: 1_000, max: 120_000 },
  );
  const statementTimeoutMs = readIntEnv(
    env.DATABASE_STATEMENT_TIMEOUT_MS,
    DEFAULT_STATEMENT_TIMEOUT_MS,
    { min: 0, max: 600_000 },
  );
  return {
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    ...(statementTimeoutMs > 0
      ? { query_timeout: statementTimeoutMs + QUERY_TIMEOUT_GRACE_MS }
      : {}),
    options:
      statementTimeoutMs > 0
        ? `${POSTGRES_CLIENT_UTF8_OPTIONS} -c statement_timeout=${statementTimeoutMs}`
        : POSTGRES_CLIENT_UTF8_OPTIONS,
  };
}

/** TypeORM DataSource fields shared by CLI + Nest. */
export function toTypeOrmPostgresOptions(connection: PostgresConnectionOptions): {
  type: "postgres";
  url?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: string;
  ssl: DatabaseSslOption;
  extra: { options: string };
} {
  const extra = { options: POSTGRES_CLIENT_UTF8_OPTIONS };

  if (connection.url) {
    return {
      type: "postgres",
      url: connection.url,
      ssl: connection.ssl,
      extra,
    };
  }

  return {
    type: "postgres",
    host: connection.host,
    port: connection.port,
    username: connection.username,
    password: connection.password,
    database: connection.database,
    ssl: connection.ssl,
    extra,
  };
}
