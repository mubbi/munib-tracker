import "server-only";
import { DrizzleQueryError } from "drizzle-orm";

export type AdminDbErrorCode = "db_connect" | "db_schema" | "db_unavailable";

const PG_UNDEFINED_TABLE = "42P01";
const PG_CONNECTION_CODES = new Set([
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "08007",
  "57P01",
  "57P02",
  "57P03",
  "53300",
]);

type PgErrorLike = {
  code?: string;
  message?: string;
};

export function extractPgError(error: unknown): PgErrorLike | null {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current === "object" && current !== null) {
      const candidate = current as PgErrorLike;
      if (typeof candidate.code === "string" && typeof candidate.message === "string") {
        return candidate;
      }
    }
    if (current instanceof Error && current.cause) {
      current = current.cause;
      continue;
    }
    break;
  }
  return null;
}

/**
 * SQLSTATE as `pg` reports it on a server error (`DatabaseError.code`): five
 * characters whose class is two digits or one of the letter classes Postgres
 * defines (F0, HV, P0, XX). Node errno codes (`EPIPE`, `ECONNREFUSED` …) never
 * match.
 */
const SQLSTATE_RE = /^(?:\d{2}|F0|HV|P0|XX)[0-9A-Z]{3}$/;
/** Errors the `pg` client / pool throw without a SQLSTATE (socket lost, pool timeout). */
const PG_CLIENT_MESSAGE_RE =
  /^(?:Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|The server does not support SSL connections)/;
/** Thrown by `getDb()` (`lib/db.ts`) before any connection is attempted. */
const DATABASE_URL_UNSET = "DATABASE_URL is not set";

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    chain.push(current);
    current = current instanceof Error ? current.cause : undefined;
  }
  return chain;
}

/**
 * Whether `error` positively came from the database layer: Drizzle's
 * `DrizzleQueryError` (wraps every failed query, connection errors included),
 * a Postgres server error carrying a SQLSTATE, a `pg` client connection error,
 * or `getDb()`'s missing-URL error. Anything else (an OAuth `fetch` failure
 * with an `ECONNREFUSED` cause, a JWT error …) is not a database error.
 */
export function isAdminDatabaseError(error: unknown): boolean {
  return errorChain(error).some((node) => {
    if (node instanceof DrizzleQueryError) return true;
    if (typeof node !== "object" || node === null) return false;
    const { code, message } = node as PgErrorLike;
    if (typeof code === "string" && SQLSTATE_RE.test(code)) return true;
    if (node instanceof Error) {
      return message === DATABASE_URL_UNSET || PG_CLIENT_MESSAGE_RE.test(node.message);
    }
    return false;
  });
}

/**
 * The database error code for an error positively identified as coming from
 * the database layer ({@link isAdminDatabaseError}), else `null` — so callers
 * mixing DB work with other work (the OAuth callback) never mislabel a
 * non-database failure as a database one.
 */
export function identifyAdminDatabaseError(error: unknown): AdminDbErrorCode | null {
  if (!isAdminDatabaseError(error)) return null;
  const texts = errorChain(error).map((node) => (node instanceof Error ? node.message : ""));
  if (texts.includes(DATABASE_URL_UNSET)) return "db_connect";
  if (texts.some((text) => PG_CLIENT_MESSAGE_RE.test(text))) return "db_connect";
  return classifyAdminDatabaseError(error);
}

/**
 * Classify an error already known to be a database failure (e.g. the DB health
 * probe). Defaults to `db_unavailable`; use {@link identifyAdminDatabaseError}
 * when the error may not be a database error at all.
 */
export function classifyAdminDatabaseError(error: unknown): AdminDbErrorCode {
  const pg = extractPgError(error);
  if (pg?.code === PG_UNDEFINED_TABLE) {
    return "db_schema";
  }
  if (pg?.code && PG_CONNECTION_CODES.has(pg.code)) {
    return "db_connect";
  }

  const text = flattenError(error).toLowerCase();
  const pgMessage = pg?.message?.toLowerCase() ?? "";

  if (
    (text.includes("does not exist") || pgMessage.includes("does not exist")) &&
    (text.includes("relation") || text.includes("admin_") || pgMessage.includes("relation"))
  ) {
    return "db_schema";
  }

  if (
    text.includes("econnrefused") ||
    text.includes("etimedout") ||
    text.includes("enotfound") ||
    text.includes("connection terminated") ||
    text.includes("connection timeout") ||
    text.includes("password authentication failed") ||
    text.includes("certificate") ||
    text.includes("self_signed") ||
    text.includes("ssl") ||
    text.includes("getaddrinfo") ||
    pgMessage.includes("timeout") ||
    pgMessage.includes("terminated")
  ) {
    return "db_connect";
  }

  return "db_unavailable";
}

function flattenError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [error.message];
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    parts.push(cause.message);
  } else if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { message?: unknown }).message;
    if (typeof message === "string") parts.push(message);
  }
  return parts.join(" ");
}

export function adminDbErrorMessage(code: AdminDbErrorCode): string {
  switch (code) {
    case "db_schema":
      return "Admin tables were not found in the database this deployment connected to. Copy DATABASE_URL verbatim from the API Vercel project (same Supabase project and database name), redeploy admin, then check /api/health/db?iAmAdmin=1.";
    case "db_connect":
      return "Could not connect to Postgres (network, auth, or TLS). Set DATABASE_URL on the admin Vercel project to the exact same value as the API project, then check /api/health/db?iAmAdmin=1.";
    default:
      return "Database error during sign-in. Open /api/health/db?iAmAdmin=1 for diagnostics and check Vercel function logs for the underlying Postgres error.";
  }
}

export function sanitizeDatabaseErrorDetail(error: unknown): string {
  const pg = extractPgError(error);
  const base = pg?.message ?? (error instanceof Error ? error.message : String(error));
  const code = pg?.code ? ` [${pg.code}]` : "";
  return `${base}${code}`
    .replace(/postgresql:\/\/[^\s]+/gi, "postgresql://***")
    .replace(/postgres:\/\/[^\s]+/gi, "postgres://***")
    .slice(0, 280);
}

const PG_UNIQUE_VIOLATION = "23505";

/**
 * Whether `error` (anywhere in its cause chain, e.g. wrapped by Drizzle) is a
 * Postgres unique-constraint violation — a lost race between a pre-check and
 * the INSERT/UPDATE that callers map to a fixed `*_exists` action code.
 */
export function isUniqueViolation(error: unknown): boolean {
  return extractPgError(error)?.code === PG_UNIQUE_VIOLATION;
}
