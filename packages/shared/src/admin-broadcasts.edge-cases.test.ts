import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ADMIN_BROADCAST_CATEGORIES,
  ADMIN_BROADCAST_STATUSES,
  ADMIN_BROADCAST_TEMPLATES,
  adminBroadcastCategoryLabel,
  adminBroadcastStatusLabel,
  adminBroadcastTemplatesByGroup,
  broadcastFieldUsage,
  broadcastFiltersEqual,
  canonicalBroadcastFilters,
  chunkArray,
  isAllowedNotificationExternalUrl,
  isAllowedWebPushEndpoint,
  isBroadcastScheduleReady,
  isUserLocalWallClockDue,
  isValidExpoPushToken,
  mapWithConcurrency,
  parseBroadcastWallClock,
  splitAtDisplayLimit,
  validateBroadcastLink,
  WEB_PUSH_ENDPOINT_MAX_LENGTH,
  wallClockToUtcDate,
} from "./admin-broadcasts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isAllowedWebPushEndpoint — edge cases", () => {
  const FCM = "https://fcm.googleapis.com/fcm/send/";

  it("accepts an endpoint of exactly the maximum length and rejects one character more", () => {
    const exact = FCM + "a".repeat(WEB_PUSH_ENDPOINT_MAX_LENGTH - FCM.length);
    expect(exact).toHaveLength(WEB_PUSH_ENDPOINT_MAX_LENGTH);
    expect(isAllowedWebPushEndpoint(exact)).toBe(true);
    expect(isAllowedWebPushEndpoint(`${exact}a`)).toBe(false);
  });

  it.each([
    ["an upper-case host", "https://FCM.GOOGLEAPIS.COM/fcm/send/abc"],
    ["the explicit default port (normalised away)", "https://fcm.googleapis.com:443/fcm/send/abc"],
    ["a subdomain of a suffix entry", "https://api.push.apple.com/3/device/abc"],
    ["a Mozilla autopush shard", "https://updates-autopush.push.services.mozilla.com/wpush/v1/x"],
    ["the legacy GCM host", "https://android.googleapis.com/gcm/send/abc"],
  ])("accepts %s", (_label, endpoint) => {
    expect(isAllowedWebPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ["a username without a password", "https://user@fcm.googleapis.com/fcm/send/abc"],
    ["a password without a username", "https://:secret@fcm.googleapis.com/fcm/send/abc"],
    ["the bare apex of a suffix entry", "https://push.apple.com/x"],
    ["the suffix entry itself as a host label", "https://.push.apple.com/x"],
    ["a trailing-dot host", "https://fcm.googleapis.com./fcm/send/abc"],
    ["a suffix embedded mid-host", "https://a.push.apple.com.evil.example/x"],
    ["a websocket URL", "wss://fcm.googleapis.com/fcm/send/abc"],
    ["port 80 over https", "https://fcm.googleapis.com:80/fcm/send/abc"],
    ["an empty string", ""],
  ])("rejects %s", (_label, endpoint) => {
    expect(isAllowedWebPushEndpoint(endpoint)).toBe(false);
  });

  it.each([null, undefined, {}, ["https://fcm.googleapis.com/x"], new URL(`${FCM}abc`)])(
    "rejects the non-string %j",
    (value) => {
      expect(isAllowedWebPushEndpoint(value)).toBe(false);
    },
  );
});

describe("isValidExpoPushToken — edge cases", () => {
  it.each([
    ["a lower-case prefix", "exponentpushtoken[abc]"],
    ["a missing closing bracket", "ExponentPushToken[abc"],
    ["text after the bracket", "ExponentPushToken[abc]x"],
    ["text before the prefix", "xExponentPushToken[abc]"],
    ["a newline inside the id", "ExponentPushToken[ab\nc]"],
    ["a dot in the id", "ExponentPushToken[a.b]"],
  ])("rejects %s", (_label, token) => {
    expect(isValidExpoPushToken(token)).toBe(false);
  });

  it("rejects objects that stringify like a token", () => {
    expect(isValidExpoPushToken({ toString: () => "ExponentPushToken[abc]" })).toBe(false);
    expect(isValidExpoPushToken(null)).toBe(false);
  });
});

describe("validateBroadcastLink — edge cases", () => {
  it("trims an allowlisted internal screen before checking it", () => {
    expect(() => validateBroadcastLink("internal", "  /dua  ")).not.toThrow();
  });

  it("rejects a missing internal screen and a case variant of a listed one", () => {
    expect(() => validateBroadcastLink("internal")).toThrow(
      "Select an in-app screen for internal links",
    );
    expect(() => validateBroadcastLink("internal", "/DUA")).toThrow(/allowlisted screens/);
  });

  it.each([
    "https://munibtracker.app/learn",
    "https://my.munibtracker.app/quran",
    "https://admin.munibtracker.app/",
    "  https://munibtracker.app/  ",
    "https://munibtracker.app:443/x",
  ])("accepts the allowlisted external URL %s", (url) => {
    expect(() => validateBroadcastLink("external", undefined, url)).not.toThrow();
    expect(isAllowedNotificationExternalUrl(url)).toBe(true);
  });

  it.each([
    ["plain http", "http://munibtracker.app/"],
    ["the API host (not a page users should open)", "https://api.munibtracker.app/"],
    ["a non-default port", "https://munibtracker.app:8443/"],
    ["a lookalike subdomain", "https://munibtracker.app.evil.example/"],
    ["a javascript: URL", "javascript:alert(1)"],
    ["an unparseable URL", "https://"],
  ])("rejects %s", (_label, url) => {
    expect(() => validateBroadcastLink("external", undefined, url)).toThrow(/allowlisted domain/);
    expect(isAllowedNotificationExternalUrl(url)).toBe(false);
  });

  it("requires the external URL to be non-blank", () => {
    expect(() => validateBroadcastLink("external", undefined, "   ")).toThrow(
      "External URL is required",
    );
    expect(() => validateBroadcastLink("external")).toThrow("External URL is required");
  });

  it("ignores link fields when the link type is none", () => {
    expect(() => validateBroadcastLink("none", "/not-listed", "http://evil.example")).not.toThrow();
  });
});

describe("parseBroadcastWallClock — impossible and boundary dates", () => {
  it.each([
    ["Feb 29 in a common year", "2026-02-29", "10:00"],
    ["Apr 31", "2026-04-31", "10:00"],
    ["month 00", "2026-00-10", "10:00"],
    ["day 00", "2026-01-00", "10:00"],
    ["year 0000", "0000-01-01", "10:00"],
    ["a single-digit month", "2026-1-05", "10:00"],
    ["a single-digit hour", "2026-01-05", "9:05"],
    ["seconds in the time", "2026-01-05", "09:05:00"],
    ["an ISO datetime as the date", "2026-01-05T10:00", "10:00"],
    ["a 12-hour time", "2026-01-05", "10:00 PM"],
  ])("returns null for %s", (_label, date, time) => {
    expect(parseBroadcastWallClock(date, time)).toBeNull();
  });

  it("accepts Feb 29 in a leap year and the last minute of the year", () => {
    expect(parseBroadcastWallClock("2028-02-29", "00:00")).toEqual({
      year: 2028,
      month: 2,
      day: 29,
      hour: 0,
      minute: 0,
    });
    expect(parseBroadcastWallClock("2026-12-31", "23:59")).toEqual({
      year: 2026,
      month: 12,
      day: 31,
      hour: 23,
      minute: 59,
    });
  });

  it("keeps years below 100 as written (no 19xx mapping)", () => {
    const wall = parseBroadcastWallClock("0050-06-15", "12:30");
    expect(wall).toEqual({ year: 50, month: 6, day: 15, hour: 12, minute: 30 });
    if (!wall) throw new Error("expected a wall clock");
    const at = wallClockToUtcDate(wall);
    expect(at.getUTCFullYear()).toBe(50);
    expect(at.getUTCMonth()).toBe(5);
    expect(at.getUTCDate()).toBe(15);
    expect(at.getUTCHours()).toBe(12);
    expect(at.getUTCMinutes()).toBe(30);
  });
});

describe("isBroadcastScheduleReady — Date values", () => {
  const now = new Date("2026-03-01T12:00:00Z");

  it("compares a Date scheduledAt against now (inclusive)", () => {
    const ready = (scheduledAt: Date) =>
      isBroadcastScheduleReady(
        { scheduleMode: "fixed_utc", scheduledAt, status: "scheduled" },
        now,
      );
    expect(ready(new Date("2026-03-01T12:00:00Z"))).toBe(true);
    expect(ready(new Date("2026-03-01T11:00:00Z"))).toBe(true);
    expect(ready(new Date("2026-03-01T12:00:00.001Z"))).toBe(false);
    expect(ready(new Date(Number.NaN))).toBe(false);
  });

  it("is not ready for an unknown mode without a time, and treats an empty string as missing", () => {
    expect(isBroadcastScheduleReady({ scheduleMode: "legacy", status: "scheduled" }, now)).toBe(
      false,
    );
    expect(
      isBroadcastScheduleReady({ scheduleMode: "fixed_utc", scheduledAt: "", status: "s" }, now),
    ).toBe(false);
  });
});

describe("isUserLocalWallClockDue — degenerate inputs", () => {
  const wall = { year: 2026, month: 3, day: 1, hour: 12, minute: 0 };
  const now = new Date(Date.UTC(2026, 2, 1, 12, 5));

  it("treats an empty time zone as UTC", () => {
    expect(isUserLocalWallClockDue(wall, "", now, 20)).toBe(true);
    expect(isUserLocalWallClockDue(wall, "", now, 4)).toBe(false);
  });

  it("is never due for a negative window, or when the wall clock is not a real date", () => {
    expect(isUserLocalWallClockDue(wall, "UTC", now, -1)).toBe(false);
    expect(isUserLocalWallClockDue({ ...wall, year: Number.NaN }, "UTC", now, 20)).toBe(false);
  });

  it("is never due when the zone formatter yields no date parts", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockReturnValue([]);
    expect(isUserLocalWallClockDue(wall, "UTC", now, 1_000_000)).toBe(false);
  });
});

describe("canonicalBroadcastFilters / broadcastFiltersEqual", () => {
  it("sorts lists, floors positive day counts and drops empty or non-positive values", () => {
    expect(
      canonicalBroadcastFilters({
        locales: ["ur", "ar", "en"],
        activeWithinDays: 7.9,
        inactiveForDays: 30.2,
        platforms: ["web", "ios", "android"],
      }),
    ).toEqual({
      locales: ["ar", "en", "ur"],
      activeWithinDays: 7,
      inactiveForDays: 30,
      platforms: ["android", "ios", "web"],
    });
    expect(
      canonicalBroadcastFilters({
        locales: [],
        activeWithinDays: 0,
        inactiveForDays: -5,
        platforms: [],
      }),
    ).toEqual({});
    expect(canonicalBroadcastFilters({})).toEqual({});
  });

  it("drops unknown platforms and does not mutate the input", () => {
    const raw = {
      locales: ["ur", "en"],
      platforms: ["web", "tvos", "ios"] as unknown as ("ios" | "android" | "web")[],
    };
    expect(canonicalBroadcastFilters(raw).platforms).toEqual(["ios", "web"]);
    expect(raw.locales).toEqual(["ur", "en"]);
  });

  it("compares filters independent of order and of no-op fields", () => {
    expect(
      broadcastFiltersEqual(
        { locales: ["en", "ar"], platforms: ["web", "ios"], activeWithinDays: 7.5 },
        {
          platforms: ["ios", "web"],
          locales: ["ar", "en"],
          activeWithinDays: 7,
          inactiveForDays: 0,
        },
      ),
    ).toBe(true);
    expect(broadcastFiltersEqual({ locales: ["en"] }, { locales: ["ar"] })).toBe(false);
    expect(broadcastFiltersEqual({}, { activeWithinDays: 1 })).toBe(false);
  });
});

describe("chunkArray", () => {
  it("splits into chunks of the given size with a shorter last chunk", () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkArray([1, 2, 3], 3)).toEqual([[1, 2, 3]]);
    expect(chunkArray([], 3)).toEqual([]);
  });

  it("returns the whole list as one chunk for a non-positive size", () => {
    const items = [1, 2, 3];
    expect(chunkArray(items, 0)).toEqual([[1, 2, 3]]);
    expect(chunkArray(items, -1)).toEqual([[1, 2, 3]]);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps result order and never runs more than `concurrency` calls at once", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      // Finish in reverse order of start so ordering depends on the index, not completion.
      for (let i = 0; i < 6 - n; i += 1) await Promise.resolve();
      active -= 1;
      return n * 10;
    });
    expect(results).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
  });

  it("runs one at a time for a concurrency below 1, and handles an empty list", async () => {
    let active = 0;
    let peak = 0;
    const fn = async (n: number) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return n + 1;
    };
    await expect(mapWithConcurrency([1, 2, 3], 0, fn)).resolves.toEqual([2, 3, 4]);
    expect(peak).toBe(1);
    await expect(mapWithConcurrency([], 4, fn)).resolves.toEqual([]);
  });

  it("skips holes (undefined items) without calling the mapper", async () => {
    const fn = vi.fn(async (n: number) => n * 2);
    const results = await mapWithConcurrency([1, undefined, 3] as number[], 3, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(3);
    expect(results[0]).toBe(2);
    expect(results[1]).toBeUndefined();
    expect(results[2]).toBe(6);
  });

  it("rejects with the mapper's error", async () => {
    await expect(
      mapWithConcurrency([1, 2], 2, async (n) => {
        if (n === 2) throw new Error("boom");
        return n;
      }),
    ).rejects.toThrow("boom");
  });
});

describe("labels", () => {
  it("labels every category and humanises unknown ones", () => {
    expect(ADMIN_BROADCAST_CATEGORIES.map(adminBroadcastCategoryLabel)).toEqual([
      "General",
      "Product news",
      "Content",
      "Reminder",
    ]);
    expect(adminBroadcastCategoryLabel("seasonal_campaign")).toBe("seasonal campaign");
  });

  it("labels every status and passes unknown ones through", () => {
    expect(ADMIN_BROADCAST_STATUSES.map(adminBroadcastStatusLabel)).toEqual([
      "Pending",
      "Scheduled",
      "Processing",
      "Completed",
      "Failed",
      "Cancelled",
    ]);
    expect(adminBroadcastStatusLabel("paused")).toBe("paused");
  });
});

describe("templates", () => {
  it("returns every template for 'all' and only the group's templates otherwise", () => {
    expect(adminBroadcastTemplatesByGroup("all")).toEqual(ADMIN_BROADCAST_TEMPLATES);
    expect(adminBroadcastTemplatesByGroup("content").map((t) => t.id)).toEqual(["content_update"]);
    expect(adminBroadcastTemplatesByGroup("product").map((t) => t.id)).toEqual(["whats_new"]);
    expect(adminBroadcastTemplatesByGroup("general").map((t) => t.id)).toEqual(["gentle_reminder"]);
  });

  it("only links templates to allowlisted screens", () => {
    for (const t of ADMIN_BROADCAST_TEMPLATES) {
      expect(() => validateBroadcastLink("internal", t.internalScreen)).not.toThrow();
    }
  });
});

describe("splitAtDisplayLimit", () => {
  it("keeps text at or under the limit whole", () => {
    expect(splitAtDisplayLimit("hello", 5)).toEqual({
      visible: "hello",
      truncated: "",
      overLimit: false,
    });
    expect(splitAtDisplayLimit("", 0)).toEqual({ visible: "", truncated: "", overLimit: false });
  });

  it("splits text over the limit", () => {
    expect(splitAtDisplayLimit("hello world", 5)).toEqual({
      visible: "hello",
      truncated: " world",
      overLimit: true,
    });
  });
});

describe("broadcastFieldUsage", () => {
  it("includes a subtitle row only on surfaces that show one", () => {
    const fields = { title: "T", subtitle: "S", body: "B" };
    expect(broadcastFieldUsage("ios_push", fields).map((r) => r.field)).toEqual([
      "title",
      "subtitle",
      "body",
    ]);
    expect(broadcastFieldUsage("in_app", fields).map((r) => r.field)).toEqual([
      "title",
      "subtitle",
      "body",
    ]);
    expect(broadcastFieldUsage("android_push", fields).map((r) => r.field)).toEqual([
      "title",
      "body",
    ]);
    expect(broadcastFieldUsage("web_push", fields).map((r) => r.field)).toEqual(["title", "body"]);
  });

  it("reports length, limit, overflow and hidden characters per field", () => {
    const rows = broadcastFieldUsage("android_push", {
      title: "x".repeat(50),
      body: "y".repeat(95),
    });
    expect(rows).toEqual([
      {
        field: "title",
        label: "Title",
        length: 50,
        visibleLimit: 50,
        overLimit: false,
        hiddenCount: 0,
      },
      {
        field: "body",
        label: "Body",
        length: 95,
        visibleLimit: 90,
        overLimit: true,
        hiddenCount: 5,
      },
    ]);
  });

  it("counts a missing subtitle as empty", () => {
    const subtitle = broadcastFieldUsage("ios_push", { title: "T", body: "B" }).find(
      (r) => r.field === "subtitle",
    );
    expect(subtitle).toMatchObject({
      length: 0,
      visibleLimit: 50,
      overLimit: false,
      hiddenCount: 0,
    });
  });
});
