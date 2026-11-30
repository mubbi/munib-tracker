import { QueryFailedError } from "typeorm";

/**
 * True for a unique / primary-key violation on Postgres (`23505`) or SQLite
 * (`SQLITE_CONSTRAINT_UNIQUE` / `_PRIMARYKEY`, used by tests). Lets callers
 * treat "already exists" as an expected outcome without swallowing every other
 * database error.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = (error as QueryFailedError & { driverError?: unknown }).driverError as
    | { code?: unknown; message?: unknown }
    | undefined;
  const code = driverError?.code ?? (error as { code?: unknown }).code;
  if (code === "23505") return true;
  if (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY") return true;
  const message = typeof driverError?.message === "string" ? driverError.message : error.message;
  return /UNIQUE constraint failed/i.test(message);
}
