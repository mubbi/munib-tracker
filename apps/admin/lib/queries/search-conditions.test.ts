import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import { hashDeviceId } from "../device-id";
import { contactSearchCondition } from "./contact-messages";
import { appFeedbackWhere } from "./feedback";
import { ossFailureWhere } from "./oss-content-failures";
import { getContentReport, reportsSearchCondition, reportsWhere } from "./reports";
import {
  deviceIdMatch,
  getUserDetail,
  pushTokenDeviceIdMatch,
  userTextSearchCondition,
} from "./users";

vi.mock("../db", () => ({
  getDb: vi.fn(() => {
    throw new Error("must not query the database");
  }),
}));

const dialect = new PgDialect();
const render = (condition: SQL | undefined) => {
  if (!condition) throw new Error("expected a condition");
  return dialect.sqlToQuery(condition);
};

const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

describe("Users search", () => {
  it("never compares the uuid id column to an email (no 22P02 on email search)", () => {
    const { sql, params } = render(userTextSearchCondition("alice@example.com"));
    expect(sql).not.toContain('"users"."id" =');
    expect(sql).not.toContain('"users"."id" in');
    expect(sql).toContain('"users"."email" ilike');
    // Email and display name only — the plaintext device id column is never searched.
    expect(params).toEqual(["%alice@example.com%", "%alice@example.com%"]);
  });

  it("adds the id predicate only for a real UUID", () => {
    const { sql, params } = render(userTextSearchCondition(UUID.toUpperCase()));
    expect(sql).toContain('"users"."id" = $3');
    expect(params[2]).toBe(UUID);
  });

  it("drops non-UUID device matches and escapes LIKE wildcards", () => {
    const { sql, params } = render(userTextSearchCondition("50%_off\\", ["not-a-uuid", UUID]));
    expect(sql).toContain('"users"."id" in ($3)');
    expect(params[0]).toBe("%50\\%\\_off\\\\%");
    expect(params[2]).toBe(UUID);
  });

  it("caps very long search text", () => {
    const { params } = render(userTextSearchCondition("x".repeat(5000)));
    expect(String(params[0]).length).toBe(202);
  });

  it("returns no detail (404) for a malformed id without touching the DB", async () => {
    await expect(getUserDetail("alice@example.com")).resolves.toBeNull();
  });
});

describe("Device-id lookup", () => {
  it("matches users.deviceIdHash only — never the legacy plaintext column", () => {
    const { sql, params } = dialect.sqlToQuery(deviceIdMatch("device-abc-123"));
    expect(sql).toBe('"users"."deviceIdHash" in ($1)');
    expect(params).toEqual([hashDeviceId("device-abc-123")]);
  });

  it("matches hashed push_tokens.deviceId only", () => {
    const { sql, params } = dialect.sqlToQuery(pushTokenDeviceIdMatch(" device-abc-123 "));
    expect(sql).toBe('"push_tokens"."deviceId" in ($1)');
    expect(params).toEqual([hashDeviceId("device-abc-123")]);
  });

  it("never searches the plaintext device id in the Users search box", () => {
    expect(render(userTextSearchCondition("device-abc-123")).sql).not.toContain(
      '"users"."deviceId"',
    );
  });

  it("also accepts a pasted hash", () => {
    const pasted = hashDeviceId("x").toUpperCase();
    const { params } = dialect.sqlToQuery(deviceIdMatch(pasted));
    expect(params).toContain(pasted.toLowerCase());
  });
});

describe("Reports search", () => {
  it("searches text columns only for free text", () => {
    const { sql } = render(reportsSearchCondition("broken ayah"));
    expect(sql).not.toContain('"content_reports"."id" =');
    expect(sql).toContain('"content_reports"."description" ilike');
  });

  it("matches reporter email only for roles that may see user data (ADM-18)", () => {
    expect(render(reportsSearchCondition("alice@example.com")).sql).not.toContain(
      '"users"."email"',
    );
    expect(render(reportsSearchCondition("alice@example.com", true)).sql).toContain(
      '"users"."email" ilike',
    );
  });

  it("matches the report id for a UUID query", () => {
    const { sql } = render(reportsSearchCondition(UUID));
    expect(sql).toContain('"content_reports"."id" = ');
  });

  it("turns a malformed userId filter into a match-nothing predicate", () => {
    const { sql, params } = render(reportsWhere({ userId: "nope" }));
    expect(sql).toBe("false");
    expect(params).toEqual([]);
  });

  it("returns no detail for a malformed report id", async () => {
    await expect(getContentReport("x")).resolves.toBeNull();
  });
});

describe("Contact-messages search", () => {
  it("does not bind free text to the uuid id column", () => {
    const { sql } = render(contactSearchCondition("someone@example.com"));
    expect(sql).not.toContain('"contact_messages"."id" =');
    expect(sql).toContain('"contact_messages"."email" ilike');
  });

  it("is undefined for blank input", () => {
    expect(contactSearchCondition("   ")).toBeUndefined();
  });
});

describe("identity-free search for non-support roles (ADM-18)", () => {
  it("feedback search skips device id and user email unless allowed", () => {
    const hidden = render(appFeedbackWhere({ q: "device-123" })).sql;
    expect(hidden).not.toContain('"deviceId"');
    expect(hidden).not.toContain('"users"."email"');
    const shown = render(appFeedbackWhere({ q: "device-123", includeUserIdentity: true })).sql;
    expect(shown).toContain('"app_feedback"."deviceId" ilike');
    expect(shown).toContain('"users"."email" ilike');
  });

  it("OSS failure search skips user email unless allowed", () => {
    expect(render(ossFailureWhere({ q: "a@b.co" })).sql).not.toContain('"users"."email"');
    expect(render(ossFailureWhere({ q: "a@b.co", includeUserIdentity: true })).sql).toContain(
      '"users"."email" ilike',
    );
  });
});
