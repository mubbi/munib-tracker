import { GUEST_FOOTPRINT_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  COUNTED_USER_SQL,
  classifyGuest,
  guestQualityCondition,
  HUMAN_SIGNAL_SQL,
  LINKED_USER_SQL,
  parseGuestQuality,
  SIGNUP_PERSON_SQL,
  TOMBSTONE_EMAIL_PATTERN,
  UNVERIFIED_GUEST_SQL,
  VERIFIED_GUEST_SQL,
} from "./guest-quality";
import { isTombstoneEmail } from "./utils";

const dialect = new PgDialect();
const render = (q: Parameters<PgDialect["sqlToQuery"]>[0]) => dialect.sqlToQuery(q).sql;

describe("guest quality SQL", () => {
  it("correlates every human signal with the outer users row", () => {
    const sql = render(HUMAN_SIGNAL_SQL);
    expect(sql).toContain('"auth_sessions"."rotatedAt" is not null');
    expect(sql).toMatch(
      /select count\(\*\) from "auth_sessions" where "auth_sessions"\."userId" = "users"\."id"\) > 1/,
    );
    expect(sql).toContain('from "auth_sessions" where "auth_sessions"."userId" = "users"."id"');
    for (const { table, column } of GUEST_FOOTPRINT_COLUMNS) {
      expect(sql).toContain(`from "${table}" where "${table}"."${column}" = "users"."id"`);
    }
    // Ops data is not evidence of a person (it only blocks deletion in the API).
    expect(sql).not.toContain("oss_content_download_failures");
  });

  it("splits guests into verified and unverified with the same signal", () => {
    expect(render(VERIFIED_GUEST_SQL)).toMatch(/^\("users"\."accountType" = 'guest' and \(/);
    expect(render(UNVERIFIED_GUEST_SQL)).toMatch(/^\("users"\."accountType" = 'guest' and not \(/);
  });

  it("counts live linked accounts and verified guests only", () => {
    const { sql, params } = dialect.sqlToQuery(COUNTED_USER_SQL);
    expect(sql).toMatch(
      /^\(\("users"\."accountType" = 'user' and not \(coalesce\("users"\."email", ''\) ~\* '\^deleted_\[a-f0-9\]\{32\}_'\)\) or \("users"\."accountType" = 'guest' and \(/,
    );
    // Only the closed-account check is negated; the tombstone pattern is a literal.
    expect(sql.match(/and not/g)).toHaveLength(1);
    expect(params).toEqual([]);
  });

  it("maps the filter param to a predicate", () => {
    expect(parseGuestQuality("verified")).toBe("verified");
    expect(parseGuestQuality("unverified")).toBe("unverified");
    expect(parseGuestQuality("bots")).toBeUndefined();
    expect(parseGuestQuality(undefined)).toBeUndefined();
    expect(guestQualityCondition("verified")).toBe(VERIFIED_GUEST_SQL);
    expect(guestQualityCondition("unverified")).toBe(UNVERIFIED_GUEST_SQL);
    expect(guestQualityCondition(undefined)).toBeUndefined();
  });
});

describe("classifyGuest", () => {
  const once = [{ rotatedAt: null }];

  it("never classifies linked accounts", () => {
    expect(classifyGuest({ accountType: "user", sessions: once, footprints: {} })).toEqual({
      kind: "linked",
    });
  });

  it("treats a single never-refreshed session with no footprint as unverified", () => {
    expect(classifyGuest({ accountType: "guest", sessions: once, footprints: {} })).toEqual({
      kind: "unverified",
    });
    expect(classifyGuest({ accountType: "guest", sessions: [], footprints: {} }).kind).toBe(
      "unverified",
    );
  });

  it.each([
    ["came back", { sessions: [{ rotatedAt: null }, { rotatedAt: null }] }],
    ["stayed past a token refresh", { sessions: [{ rotatedAt: new Date() }] }],
    ["registered a push token", { footprints: { push_tokens: 1 } }],
    ["sent app feedback", { footprints: { app_feedback: 2 } }],
    ["filed a content report", { footprints: { content_reports: 1 } }],
    ["joined a circle", { footprints: { circle_members: 1 } }],
  ])("verifies a guest that %s", (reason, overrides) => {
    const result = classifyGuest({
      accountType: "guest",
      sessions: once,
      footprints: {},
      ...overrides,
    });
    expect(result.kind).toBe("verified");
    expect(result.kind === "verified" && result.reasons.join(" ")).toContain(reason);
  });
});

describe("closed accounts", () => {
  it("TOMBSTONE_EMAIL_PATTERN matches the same emails as isTombstoneEmail", () => {
    const re = new RegExp(TOMBSTONE_EMAIL_PATTERN, "i");
    for (const email of [
      `deleted_${"a1".repeat(16)}_closed`,
      `DELETED_${"F0".repeat(16)}_closed`,
      "deleted_short_closed",
      "someone@example.com",
      "",
    ]) {
      expect(re.test(email), email).toBe(isTombstoneEmail(email));
    }
  });

  it("COUNTED_USER_SQL excludes closed accounts; SIGNUP_PERSON_SQL keeps them", () => {
    expect(render(COUNTED_USER_SQL)).toContain("~*");
    expect(render(SIGNUP_PERSON_SQL)).not.toContain("~*");
    expect(render(LINKED_USER_SQL)).toContain("not");
  });
});
