import { describe, expect, it } from "vitest";

import {
  ADMIN_BROADCAST_INTERNAL_SCREENS,
  ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS,
  isAdminBroadcastInternalScreen,
  isAllowedWebPushEndpoint,
  isBroadcastScheduleReady,
  isUserLocalWallClockDue,
  isValidExpoPushToken,
  isValidWebPushSubscription,
  parseBroadcastWallClock,
  parseScheduledWallClock,
  requiresNewAppForInternalScreen,
  validateBroadcastLink,
  WEB_PUSH_SERVICE_HOSTS,
} from "./admin-broadcasts";

const KEYS = { p256dh: "BNc...", auth: "tBH..." };
const sub = (endpoint: unknown, keys: unknown = KEYS) => ({ endpoint, keys });

describe("isValidWebPushSubscription (PKG-1: push-service allowlist)", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QF2x",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (endpoint) => {
    expect(isValidWebPushSubscription(sub(endpoint))).toBe(true);
  });

  it.each([
    ["the cloud metadata service", "https://169.254.169.254/latest/meta-data"],
    ["an arbitrary https host", "https://evil.example/collect"],
    ["credentials in the URL", "https://user:pw@fcm.googleapis.com/fcm/send/abc"],
    ["a non-default port", "https://fcm.googleapis.com:8443/fcm/send/abc"],
    ["plain http", "http://fcm.googleapis.com/fcm/send/abc"],
    ["a lookalike suffix", "https://fcm.googleapis.com.evil.example/x"],
    ["a bare suffix host", "https://notify.windows.com/x"],
    ["a non-URL", "not a url"],
    ["a non-string endpoint", 42],
    ["an over-long endpoint", `https://fcm.googleapis.com/${"a".repeat(2100)}`],
  ])("rejects %s", (_label, endpoint) => {
    expect(isValidWebPushSubscription(sub(endpoint))).toBe(false);
  });

  it("rejects missing or empty keys", () => {
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    expect(isValidWebPushSubscription(sub(endpoint, null))).toBe(false);
    expect(isValidWebPushSubscription(sub(endpoint, { p256dh: "", auth: "x" }))).toBe(false);
    expect(isValidWebPushSubscription(sub(endpoint, { p256dh: "x" }))).toBe(false);
    expect(isValidWebPushSubscription(null)).toBe(false);
  });

  it("pins the push-service host allowlist (the single source of truth)", () => {
    // `@munib-tracker/surface-push-delivery` re-exports this list (identity
    // checked in its `shared-validators.test.ts`); changing it changes every sender.
    expect(WEB_PUSH_SERVICE_HOSTS).toEqual([
      "fcm.googleapis.com",
      "android.googleapis.com",
      "updates.push.services.mozilla.com",
      ".push.services.mozilla.com",
      "web.push.apple.com",
      ".push.apple.com",
      ".notify.windows.com",
    ]);
    expect(isAllowedWebPushEndpoint("https://fcm.googleapis.com/x")).toBe(true);
  });
});

describe("isValidExpoPushToken (also used by surface-push-delivery)", () => {
  it.each([
    ["ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]", true],
    ["ExpoPushToken[abc_DEF-123]", true],
    ["  ExponentPushToken[abc]  ", true],
    ["ExponentPushToken[a]b]", false],
    ["ExponentPushToken[]", false],
    ["ExponentPushToken[a b]", false],
    ["ExponentPushToken[<script>]", false],
    ["FCM:abc", false],
  ])("%j -> %j", (token, expected) => {
    expect(isValidExpoPushToken(token)).toBe(expected);
  });

  it("rejects non-strings", () => {
    expect(isValidExpoPushToken(undefined)).toBe(false);
    expect(isValidExpoPushToken(123)).toBe(false);
  });
});

describe("isUserLocalWallClockDue (PKG-6: across local midnight)", () => {
  const wall = (day: number, hour: number, minute: number) => ({
    year: 2026,
    month: 3,
    day,
    hour,
    minute,
  });

  it("matches a 23:50 target for a user at 00:05 the next local day", () => {
    // 2026-03-02 00:05 in UTC.
    const now = new Date(Date.UTC(2026, 2, 2, 0, 5));
    expect(isUserLocalWallClockDue(wall(1, 23, 50), "UTC", now, 20)).toBe(true);
  });

  it("matches a 00:10 target for a user at 23:55 the previous local day", () => {
    const now = new Date(Date.UTC(2026, 2, 1, 23, 55));
    expect(isUserLocalWallClockDue(wall(2, 0, 10), "UTC", now, 20)).toBe(true);
  });

  it("uses the user's zone (Asia/Karachi, UTC+5)", () => {
    // 19:05 UTC on Mar 1 = 00:05 on Mar 2 in Karachi.
    const now = new Date(Date.UTC(2026, 2, 1, 19, 5));
    expect(isUserLocalWallClockDue(wall(1, 23, 50), "Asia/Karachi", now, 20)).toBe(true);
    expect(isUserLocalWallClockDue(wall(1, 23, 50), "UTC", now, 20)).toBe(false);
  });

  it("still rejects the same clock time on another day and outside the window", () => {
    const now = new Date(Date.UTC(2026, 2, 2, 23, 50));
    expect(isUserLocalWallClockDue(wall(1, 23, 50), "UTC", now, 20)).toBe(false);
    expect(isUserLocalWallClockDue(wall(2, 23, 20), "UTC", now, 20)).toBe(false);
    expect(isUserLocalWallClockDue(wall(2, 23, 30), "UTC", now, 20)).toBe(true);
  });

  it("falls back to UTC for an unknown zone and rejects a bad window", () => {
    const now = new Date(Date.UTC(2026, 2, 1, 12, 0));
    expect(isUserLocalWallClockDue(wall(1, 12, 0), "Not/AZone", now, 20)).toBe(true);
    expect(isUserLocalWallClockDue(wall(1, 12, 0), "UTC", now, Number.NaN)).toBe(false);
  });
});

describe("parseScheduledWallClock (PKG-8)", () => {
  it("reads fixed_utc as a true UTC instant, independent of the server zone", () => {
    const { scheduledAt, scheduledWallClock } = parseScheduledWallClock(
      "fixed_utc",
      "2026-03-01",
      "10:00",
    );
    expect(scheduledAt?.toISOString()).toBe("2026-03-01T10:00:00.000Z");
    expect(scheduledWallClock).toBeNull();
  });

  it("keeps the entered wall clock for user_local", () => {
    expect(parseScheduledWallClock("user_local", " 2026-03-01 ", "23:50 ")).toEqual({
      scheduledAt: new Date("2026-03-01T23:50:00.000Z"),
      scheduledWallClock: { year: 2026, month: 3, day: 1, hour: 23, minute: 50 },
    });
  });

  it.each([
    ["Feb 31 (Date would roll into March)", "2026-02-31", "10:00"],
    ["month 13", "2026-13-01", "10:00"],
    ["24:00", "2026-03-01", "24:00"],
    ["minute 60", "2026-03-01", "10:60"],
    ["a missing time", "2026-03-01", ""],
    ["free text", "tomorrow", "10:00"],
  ])("rejects %s", (_label, date, time) => {
    expect(() => parseScheduledWallClock("fixed_utc", date, time)).toThrow(
      "Invalid schedule date or time",
    );
    expect(parseBroadcastWallClock(date, time)).toBeNull();
  });

  it("returns nulls for immediate sends", () => {
    expect(parseScheduledWallClock("immediate", "", "")).toEqual({
      scheduledAt: null,
      scheduledWallClock: null,
    });
  });
});

describe("isBroadcastScheduleReady (PKG-8)", () => {
  const now = new Date("2026-03-01T12:00:00Z");

  it("is not ready for a fixed_utc schedule without a time", () => {
    expect(
      isBroadcastScheduleReady(
        { scheduleMode: "fixed_utc", scheduledAt: null, status: "scheduled" },
        now,
      ),
    ).toBe(false);
    expect(
      isBroadcastScheduleReady(
        { scheduleMode: "fixed_utc", scheduledAt: "nope", status: "scheduled" },
        now,
      ),
    ).toBe(false);
  });

  it("is ready once the fixed time has passed, and always for immediate / user_local", () => {
    const at = "2026-03-01T11:59:00Z";
    expect(
      isBroadcastScheduleReady({ scheduleMode: "fixed_utc", scheduledAt: at, status: "s" }, now),
    ).toBe(true);
    expect(
      isBroadcastScheduleReady(
        { scheduleMode: "fixed_utc", scheduledAt: "2026-03-01T12:01:00Z", status: "s" },
        now,
      ),
    ).toBe(false);
    expect(isBroadcastScheduleReady({ scheduleMode: "immediate", status: "pending" }, now)).toBe(
      true,
    );
    expect(isBroadcastScheduleReady({ scheduleMode: "user_local", status: "scheduled" }, now)).toBe(
      true,
    );
  });
});

describe("validateBroadcastLink (PKG-7: internal-screen allowlist)", () => {
  it.each(ADMIN_BROADCAST_INTERNAL_SCREENS)("accepts the allowlisted screen %s", (screen) => {
    expect(() => validateBroadcastLink("internal", screen)).not.toThrow();
    expect(isAdminBroadcastInternalScreen(screen)).toBe(true);
  });

  it.each(["/settings/delete-account", "/qibla", "https://evil.example", "dua", "/dua?x=1"])(
    "rejects the unlisted route %s",
    (screen) => {
      expect(() => validateBroadcastLink("internal", screen)).toThrow(/allowlisted screens/);
      expect(isAdminBroadcastInternalScreen(screen)).toBe(false);
    },
  );

  it("keeps the existing messages for empty and external links", () => {
    expect(() => validateBroadcastLink("internal", "  ")).toThrow(
      "Select an in-app screen for internal links",
    );
    expect(() => validateBroadcastLink("external", undefined, "")).toThrow(
      "External URL is required",
    );
    expect(() => validateBroadcastLink("external", undefined, "https://evil.example")).toThrow(
      /allowlisted domain/,
    );
    expect(() => validateBroadcastLink("none")).not.toThrow();
  });
});

describe("push validators module", () => {
  it("is what admin-broadcasts re-exports (one implementation)", async () => {
    const validators = await import("./push-validators");
    expect(WEB_PUSH_SERVICE_HOSTS).toBe(validators.WEB_PUSH_SERVICE_HOSTS);
    expect(isAllowedWebPushEndpoint).toBe(validators.isAllowedWebPushEndpoint);
    expect(isValidExpoPushToken).toBe(validators.isValidExpoPushToken);
    expect(isValidWebPushSubscription).toBe(validators.isValidWebPushSubscription);
  });
});

describe("requiresNewAppForInternalScreen", () => {
  it("flags only screens added after the legacy allowlist", () => {
    for (const screen of ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS) {
      expect(requiresNewAppForInternalScreen(screen)).toBe(false);
    }
    expect(requiresNewAppForInternalScreen("/masjids")).toBe(true);
  });
});
