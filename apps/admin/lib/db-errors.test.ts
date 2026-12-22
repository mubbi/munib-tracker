import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  adminDbErrorMessage,
  classifyAdminDatabaseError,
  extractPgError,
  identifyAdminDatabaseError,
  isAdminDatabaseError,
  isUniqueViolation,
  sanitizeDatabaseErrorDetail,
} from "./db-errors";

describe("extractPgError", () => {
  it("extracts code and message from pg error object", () => {
    const pg = { code: "42P01", message: "relation does not exist" };
    expect(extractPgError(pg)).toEqual(pg);
  });

  it("walks Error.cause chain", () => {
    const pg = { code: "08006", message: "connection failure" };
    const error = new Error("wrapper", { cause: pg });
    expect(extractPgError(error)).toEqual(pg);
  });

  it("returns null when no pg error found", () => {
    expect(extractPgError(new Error("plain"))).toBeNull();
    expect(extractPgError("string error")).toBeNull();
  });
});

describe("classifyAdminDatabaseError", () => {
  it("classifies undefined table as db_schema", () => {
    expect(classifyAdminDatabaseError({ code: "42P01", message: "relation admin_users" })).toBe(
      "db_schema",
    );
  });

  it("classifies connection codes as db_connect", () => {
    expect(classifyAdminDatabaseError({ code: "08006", message: "connection terminated" })).toBe(
      "db_connect",
    );
    expect(classifyAdminDatabaseError({ code: "57P01", message: "admin shutdown" })).toBe(
      "db_connect",
    );
  });

  it("classifies relation missing messages as db_schema", () => {
    const error = new Error('relation "admin_users" does not exist');
    expect(classifyAdminDatabaseError(error)).toBe("db_schema");
  });

  it("classifies network errors as db_connect", () => {
    expect(classifyAdminDatabaseError(new Error("connect ECONNREFUSED"))).toBe("db_connect");
    expect(classifyAdminDatabaseError(new Error("getaddrinfo ENOTFOUND"))).toBe("db_connect");
  });

  it("defaults to db_unavailable", () => {
    expect(classifyAdminDatabaseError(new Error("syntax error"))).toBe("db_unavailable");
  });
});

describe("adminDbErrorMessage", () => {
  it("returns guidance for each code", () => {
    expect(adminDbErrorMessage("db_schema")).toContain("Admin tables");
    expect(adminDbErrorMessage("db_connect")).toContain("Could not connect");
    expect(adminDbErrorMessage("db_unavailable")).toContain("Database error");
  });
});

describe("sanitizeDatabaseErrorDetail", () => {
  it("redacts postgres URLs and truncates", () => {
    const detail = sanitizeDatabaseErrorDetail(
      new Error("failed postgresql://user:secret@host/db connection"),
    );
    expect(detail).toContain("postgresql://***");
    expect(detail).not.toContain("secret");
  });

  it("includes pg code when present", () => {
    const detail = sanitizeDatabaseErrorDetail({ code: "42P01", message: "missing table" });
    expect(detail).toBe("missing table [42P01]");
  });

  it("truncates long messages", () => {
    const detail = sanitizeDatabaseErrorDetail(new Error("x".repeat(400)));
    expect(detail.length).toBeLessThanOrEqual(280);
  });
});

describe("identifyAdminDatabaseError", () => {
  const socketError = (code: string, message: string) =>
    Object.assign(new Error(message), { code, syscall: "connect" });

  it.each([
    ["a plain Error", new Error("syntax error")],
    ["a non-Error value", "terminated unexpectedly"],
    [
      "an OAuth fetch failure with an ECONNREFUSED cause",
      new TypeError("fetch failed", {
        cause: socketError("ECONNREFUSED", "connect ECONNREFUSED 142.250.1.1:443"),
      }),
    ],
    ["a bare ENOTFOUND", socketError("ENOTFOUND", "getaddrinfo ENOTFOUND oauth2.googleapis.com")],
    [
      "a TLS error",
      Object.assign(new Error("self signed certificate"), { code: "SELF_SIGNED_CERT_IN_CHAIN" }),
    ],
    [
      "a node errno that looks like five characters",
      Object.assign(new Error("write EPIPE"), { code: "EPIPE" }),
    ],
    ["a Google token error", new Error("Google token exchange failed: invalid_grant")],
    ["an unverified email", new Error("Google account email is not verified")],
  ])("returns null for %s", (_label, error) => {
    expect(isAdminDatabaseError(error)).toBe(false);
    expect(identifyAdminDatabaseError(error)).toBeNull();
  });

  it.each([
    [
      "a Drizzle query error over a missing table",
      new DrizzleQueryError(
        "select 1",
        [],
        Object.assign(new Error('relation "admin_users" does not exist'), { code: "42P01" }),
      ),
      "db_schema",
    ],
    [
      "a Drizzle query error over a refused socket",
      new DrizzleQueryError(
        "select 1",
        [],
        socketError("ECONNREFUSED", "connect ECONNREFUSED 10.0.0.5:5432"),
      ),
      "db_connect",
    ],
    [
      "a pg server error (SQLSTATE 28P01)",
      // pg's DatabaseError is an Error subclass.
      Object.assign(new Error('password authentication failed for user "x"'), { code: "28P01" }),
      "db_connect",
    ],
    [
      "a pg server error (SQLSTATE 57014)",
      Object.assign(new Error("canceling statement"), { code: "57014" }),
      "db_unavailable",
    ],
    [
      "a pg pool connect timeout",
      new Error("timeout exceeded when trying to connect"),
      "db_connect",
    ],
    ["a lost pg connection", new Error("Connection terminated unexpectedly"), "db_connect"],
    ["getDb() without DATABASE_URL", new Error("DATABASE_URL is not set"), "db_connect"],
    [
      "a SQLSTATE in the cause chain",
      new Error("outer", { cause: { code: "XX000", message: "internal" } }),
      "db_unavailable",
    ],
  ])("classifies %s", (_label, error, code) => {
    expect(isAdminDatabaseError(error)).toBe(true);
    expect(identifyAdminDatabaseError(error)).toBe(code);
  });
});

describe("classifyAdminDatabaseError error causes", () => {
  it.each([
    [
      "an Error cause",
      new Error("outer", { cause: new Error("ECONNREFUSED inner") }),
      "db_connect",
    ],
    [
      "a message-bearing cause object",
      new Error("outer", { cause: { message: "getaddrinfo ENOTFOUND db" } }),
      "db_connect",
    ],
    [
      "a cause without a string message",
      new Error("outer", { cause: { message: 42 } }),
      "db_unavailable",
    ],
    ["a non-Error value", "terminated unexpectedly", "db_unavailable"],
  ])("classifies errors with %s", (_label, error, code) => {
    expect(classifyAdminDatabaseError(error)).toBe(code);
  });
});

describe("db-errors branch edge cases", () => {
  it("does not treat a non-SQLSTATE object in the cause chain as a database error", () => {
    const error = new Error("outer", { cause: { code: "ECONNRESET", message: "socket hang up" } });
    expect(isAdminDatabaseError(error)).toBe(false);
    expect(identifyAdminDatabaseError(error)).toBeNull();
  });

  it("classifies a missing admin_ table without the word relation as db_schema", () => {
    expect(classifyAdminDatabaseError(new Error("table admin_users does not exist"))).toBe(
      "db_schema",
    );
  });

  it("uses a nested pg message when the outer text lacks it", () => {
    const error = new Error("outer", {
      cause: new Error("mid", {
        cause: { code: "XX000", message: 'relation "x" does not exist' },
      }),
    });
    expect(classifyAdminDatabaseError(error)).toBe("db_schema");
  });

  it("does not call a missing column a schema error", () => {
    expect(classifyAdminDatabaseError(new Error('column "foo" does not exist'))).toBe(
      "db_unavailable",
    );
  });

  it("stringifies a non-Error detail without a pg code", () => {
    expect(sanitizeDatabaseErrorDetail("pool exhausted")).toBe("pool exhausted");
  });
});

describe("isUniqueViolation", () => {
  it("detects 23505 through a Drizzle wrapper", () => {
    const pg = { code: "23505", message: "duplicate key value violates unique constraint" };
    expect(isUniqueViolation(new DrizzleQueryError("insert …", [], pg as unknown as Error))).toBe(
      true,
    );
    expect(isUniqueViolation(pg)).toBe(true);
  });

  it("ignores other errors", () => {
    expect(isUniqueViolation({ code: "23503", message: "fk" })).toBe(false);
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});
