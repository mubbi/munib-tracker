import { GUEST_FOOTPRINT_COLUMNS } from "@munib-tracker/shared/guest-retention";
import { describe, expect, it } from "vitest";
import {
  estimatedGuestPurgeAt,
  FOOTPRINT_LABELS,
  footprintLink,
  isSessionActive,
  parseUserSort,
  resolveUserSegment,
  USER_SEGMENTS,
  unverifiedGuestSummary,
  wouldUnverifyGuest,
} from "./user-support";

const NOW = new Date("2026-12-01T12:00:00Z");
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000);

describe("resolveUserSegment", () => {
  it.each([
    [undefined, undefined, { segment: "all" }],
    ["user", undefined, { accountType: "user", segment: "linked" }],
    ["closed", undefined, { accountType: "closed", segment: "closed" }],
    ["guest", undefined, { accountType: "guest", segment: "guests" }],
    ["junk", undefined, { segment: "all" }],
    ["guest", "verified", { accountType: "guest", guestQuality: "verified", segment: "verified" }],
  ] as const)("accountType=%s guestQuality=%s", (accountType, guestQuality, expected) => {
    expect(resolveUserSegment(accountType, guestQuality)).toEqual(expected);
  });

  it("lets guest quality win over a contradictory accountType=user", () => {
    expect(resolveUserSegment("user", "unverified")).toEqual({
      accountType: "guest",
      guestQuality: "unverified",
      segment: "unverified",
    });
  });

  it("has a tab for every resolvable segment", () => {
    const ids = USER_SEGMENTS.map((s) => s.id);
    for (const [a, q] of [
      [undefined, undefined],
      ["user", undefined],
      ["guest", undefined],
      ["guest", "verified"],
      ["guest", "unverified"],
    ] as const) {
      expect(ids).toContain(resolveUserSegment(a, q).segment);
    }
  });
});

describe("parseUserSort", () => {
  it("defaults to newest sign-ups", () => {
    expect(parseUserSort(undefined)).toBe("created");
    expect(parseUserSort("bogus")).toBe("created");
    expect(parseUserSort("lastActive")).toBe("lastActive");
  });
});

describe("isSessionActive", () => {
  it("is active only while the refresh token is valid", () => {
    expect(isSessionActive({ refreshExpiresAt: day(1) }, NOW)).toBe(true);
    expect(isSessionActive({ refreshExpiresAt: NOW }, NOW)).toBe(false);
    expect(isSessionActive({ refreshExpiresAt: day(-1) }, NOW)).toBe(false);
  });
});

describe("estimatedGuestPurgeAt", () => {
  it("is purgeDays after sign-up", () => {
    expect(estimatedGuestPurgeAt({ createdAt: day(-10) }, [], 30)).toEqual(day(20));
  });

  it("waits for the last refreshable session", () => {
    const sessions = [{ refreshExpiresAt: day(25) }, { refreshExpiresAt: day(40) }];
    expect(estimatedGuestPurgeAt({ createdAt: day(-5) }, sessions, 30)).toEqual(day(40));
  });

  it("uses the shared default when no days are given", () => {
    expect(estimatedGuestPurgeAt({ createdAt: NOW }, [])).toEqual(day(30));
  });
});

describe("unverifiedGuestSummary", () => {
  it("words the banner by session count", () => {
    expect(unverifiedGuestSummary(0)).toMatch(/No auth sessions/);
    expect(unverifiedGuestSummary(1)).toMatch(/One never-refreshed session/);
  });
});

describe("wouldUnverifyGuest", () => {
  const session = (id: string, rotatedAt: Date | null = null) => ({ id, rotatedAt });
  const guest = (
    sessions: { id: string; rotatedAt: Date | null }[],
    footprints: Record<string, number> = {},
  ) => ({ accountType: "guest" as const, sessions, footprints });

  it("flags revoking one of only two sessions", () => {
    const evidence = guest([session("a"), session("b")]);
    expect(wouldUnverifyGuest(evidence, { kind: "revokeSession", sessionId: "a" })).toBe(true);
  });

  it("flags revoking the only refreshed session", () => {
    const evidence = guest([session("a", NOW)]);
    expect(wouldUnverifyGuest(evidence, { kind: "revokeSession", sessionId: "a" })).toBe(true);
    expect(wouldUnverifyGuest(evidence, { kind: "revokeAllSessions" })).toBe(true);
  });

  it("flags clearing push tokens when they were the only evidence", () => {
    const evidence = guest([session("a")], { push_tokens: 2 });
    expect(wouldUnverifyGuest(evidence, { kind: "clearPushTokens" })).toBe(true);
  });

  it("stays quiet when other evidence remains", () => {
    const evidence = guest([session("a"), session("b")], { sync_records: 3 });
    expect(wouldUnverifyGuest(evidence, { kind: "revokeAllSessions" })).toBe(false);
    expect(wouldUnverifyGuest(evidence, { kind: "clearPushTokens" })).toBe(false);
  });

  it("never flags linked accounts or already-unverified guests", () => {
    const linked = { ...guest([session("a", NOW)]), accountType: "user" as const };
    expect(wouldUnverifyGuest(linked, { kind: "revokeAllSessions" })).toBe(false);
    expect(wouldUnverifyGuest(guest([session("a")]), { kind: "revokeAllSessions" })).toBe(false);
  });
});

describe("footprint card", () => {
  it("labels every footprint table", () => {
    for (const { table } of GUEST_FOOTPRINT_COLUMNS) expect(FOOTPRINT_LABELS[table]).toBeTruthy();
  });

  it("links reports, feedback and media to their user filter", () => {
    const id = "6a1f0c1e-8a52-4a39-9bd8-0b3c2f6c4d11";
    expect(footprintLink("content_reports", id)).toEqual({
      module: "/reports",
      href: `/reports?userId=${id}`,
    });
    expect(footprintLink("app_feedback", id)?.href).toBe(`/feedback?userId=${id}`);
    expect(footprintLink("user_media", id)?.href).toBe(`/media?userId=${id}`);
    expect(footprintLink("sync_records", id)).toBeUndefined();
  });
});
