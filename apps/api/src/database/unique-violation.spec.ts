import { QueryFailedError } from "typeorm";
import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./unique-violation";

/** A driver error as pg / better-sqlite3 throw it: an Error with extra fields. */
function driverError(message: string, fields: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(message), fields);
}

function queryFailed(driver: unknown): QueryFailedError {
  return new QueryFailedError("INSERT INTO t VALUES ($1)", ["v"], driver as Error);
}

describe("isUniqueViolation", () => {
  it.each([
    ["a Postgres unique violation (23505)", driverError("duplicate key", { code: "23505" })],
    [
      "a SQLite unique constraint",
      driverError("constraint failed", { code: "SQLITE_CONSTRAINT_UNIQUE" }),
    ],
    [
      "a SQLite primary-key constraint",
      driverError("constraint failed", { code: "SQLITE_CONSTRAINT_PRIMARYKEY" }),
    ],
    [
      "a driver that only reports the message",
      driverError("SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email"),
    ],
    ["the message in another case", driverError("unique CONSTRAINT FAILED: t.id")],
  ])("recognizes %s", (_label, driver) => {
    expect(isUniqueViolation(queryFailed(driver))).toBe(true);
  });

  it.each([
    ["a Postgres foreign-key violation", driverError("violates fk", { code: "23503" })],
    ["a Postgres not-null violation", driverError("null value", { code: "23502" })],
    [
      "a SQLite foreign-key constraint",
      driverError("FOREIGN KEY constraint failed", { code: "SQLITE_CONSTRAINT_FOREIGNKEY" }),
    ],
    ["a numeric code that only looks like 23505", driverError("boom", { code: 23505 })],
    ["a connection error", driverError("Connection terminated unexpectedly")],
  ])("does not swallow %s", (_label, driver) => {
    expect(isUniqueViolation(queryFailed(driver))).toBe(false);
  });

  it("falls back to the code copied onto the error when the driver error has none", () => {
    const error = queryFailed(driverError("constraint"));
    (error as unknown as { code: string }).code = "23505";
    expect(isUniqueViolation(error)).toBe(true);
  });

  it("reads the error's own message when the driver error has no string message", () => {
    // A non-enumerable, non-string `message` (QueryFailedError copies only enumerable fields).
    const withMessage = (message: unknown, text: string) =>
      Object.defineProperty({ toString: () => text }, "message", { value: message });
    const error = queryFailed(withMessage(42, "UNIQUE constraint failed: users.id"));
    expect(error.message).toBe("UNIQUE constraint failed: users.id");
    expect(isUniqueViolation(error)).toBe(true);

    expect(isUniqueViolation(queryFailed(withMessage(null, "disk I/O error")))).toBe(false);
  });

  it.each([
    ["a plain Error with a unique message", new Error("UNIQUE constraint failed: users.id")],
    ["a plain object carrying 23505", { code: "23505" }],
    ["a string", "23505"],
    ["null", null],
    ["undefined", undefined],
  ])("is false for %s (only QueryFailedError counts)", (_label, error) => {
    expect(isUniqueViolation(error)).toBe(false);
  });
});
