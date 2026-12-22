import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { ADMIN_BROADCAST_INTERNAL_SCREENS } from "@munib-tracker/shared/admin-broadcasts";
import { OFFICIAL_APP_WEB_ORIGIN } from "@munib-tracker/shared/constants";

import {
  deviceTimeZone,
  engageServerInApp,
  fetchInAppNotifications,
  mapServerInAppNotification,
  markAllServerInAppRead,
  markServerInAppRead,
  resolveInAppOpenTarget,
  type ServerInAppNotification,
  upsertPushToken,
} from "@/lib/notifications-api";
import { buildInAppNotification } from "@/test-support/fixtures/in-app-notifications";
import { mockApiFetch } from "@/test-support/mocks/api-client";

jest.mock(
  "@munib-tracker/api-client",
  () => require("@/test-support/mocks/api-client").apiClientMock,
);

const TOKEN = "access-token";
const AUTH = { accessToken: TOKEN };

function buildServerRow(overrides: Partial<ServerInAppNotification> = {}): ServerInAppNotification {
  return {
    id: 7,
    kind: "admin_announcement",
    title: "Ramadan update",
    body: "New features",
    createdAt: "2026-03-01T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  mockApiFetch.mockReset().mockResolvedValue({});
});

describe("mapServerInAppNotification", () => {
  it("maps a full server row", () => {
    const row = buildServerRow({
      subtitle: "Ops",
      routeData: { href: " /quran " },
      broadcastId: 3,
      readAt: "2026-03-02T00:00:00.000Z",
    });
    expect(mapServerInAppNotification(row)).toEqual({
      id: "server-7",
      serverId: 7,
      kind: "admin_announcement",
      title: "Ramadan update",
      body: "New features",
      subtitle: "Ops",
      route: "/quran",
      routeData: { href: " /quran " },
      broadcastId: 3,
      createdAt: "2026-03-01T00:00:00.000Z",
      readAt: "2026-03-02T00:00:00.000Z",
    });
  });

  it("nulls optional fields and leaves route empty without routeData", () => {
    expect(mapServerInAppNotification(buildServerRow())).toMatchObject({
      subtitle: null,
      route: undefined,
      routeData: null,
      broadcastId: null,
      readAt: null,
    });
  });

  it.each([
    ["a blank href", { href: "   " }],
    ["a non-string href", { href: 42 }],
  ])("has no route for %s", (_label, routeData) => {
    expect(mapServerInAppNotification(buildServerRow({ routeData })).route).toBeUndefined();
  });

  it.each(["reminder", "achievement", "system", "admin_announcement"])(
    "keeps the %s kind",
    (kind) => {
      expect(mapServerInAppNotification(buildServerRow({ kind })).kind).toBe(kind);
    },
  );

  it("maps unknown kinds to system", () => {
    expect(mapServerInAppNotification(buildServerRow({ kind: "promo" })).kind).toBe("system");
  });
});

describe("server calls", () => {
  it("fetches and maps the in-app inbox", async () => {
    mockApiFetch.mockResolvedValue({
      items: [buildServerRow({ id: 1 }), buildServerRow({ id: 2 })],
    });
    const items = await fetchInAppNotifications(TOKEN);
    expect(items.map((item) => item.id)).toEqual(["server-1", "server-2"]);
    expect(mockApiFetch).toHaveBeenCalledWith(
      { url: "/notifications/in-app", method: "GET" },
      AUTH,
    );
  });

  it("treats a missing items array as an empty inbox", async () => {
    await expect(fetchInAppNotifications(TOKEN)).resolves.toEqual([]);
  });

  it.each([
    [
      "marks one notification read",
      () => markServerInAppRead(TOKEN, 9),
      { url: "/notifications/in-app/9/read", method: "PATCH" },
    ],
    [
      "marks all notifications read",
      () => markAllServerInAppRead(TOKEN),
      { url: "/notifications/in-app/mark-all-read", method: "POST" },
    ],
    [
      "records engagement",
      () => engageServerInApp(TOKEN, 9, "click"),
      { url: "/notifications/in-app/9/engage", method: "POST", body: '{"action":"click"}' },
    ],
    [
      "upserts a push token",
      () =>
        upsertPushToken(TOKEN, {
          token: "ExpoPushToken[x]",
          platform: "expo",
          timeZone: "Asia/Karachi",
        }),
      {
        url: "/notifications/push-token",
        method: "PUT",
        body: '{"token":"ExpoPushToken[x]","platform":"expo","timeZone":"Asia/Karachi"}',
      },
    ],
  ])("%s", async (_label, call, request) => {
    await call();
    expect(mockApiFetch).toHaveBeenCalledWith(request, AUTH);
  });

  describe("device time zone on push-token registration", () => {
    const sentBody = () =>
      JSON.parse(String((mockApiFetch.mock.calls[0]?.[0] as { body?: string } | undefined)?.body));
    const stubZone = (impl: () => { timeZone?: unknown }) =>
      jest
        .spyOn(Intl, "DateTimeFormat")
        .mockImplementation(() => ({ resolvedOptions: impl }) as unknown as Intl.DateTimeFormat);
    afterEach(() => jest.restoreAllMocks());

    it("sends the device's IANA zone by default", async () => {
      stubZone(() => ({ timeZone: "Europe/London" }));

      await upsertPushToken(TOKEN, { token: "ExpoPushToken[x]", platform: "expo" });

      expect(sentBody()).toEqual({
        token: "ExpoPushToken[x]",
        platform: "expo",
        timeZone: "Europe/London",
      });
    });

    it.each([
      [
        "Intl throws",
        () => {
          throw new RangeError("no tz data");
        },
      ],
      ["the zone is empty", () => ({ timeZone: "  " })],
      ["the zone is missing", () => ({})],
    ])("omits the zone when %s", async (_label, impl) => {
      stubZone(impl as () => { timeZone?: unknown });

      expect(deviceTimeZone()).toBeUndefined();
      await upsertPushToken(TOKEN, { token: "ExpoPushToken[x]", platform: "expo" });

      expect(sentBody()).toEqual({ token: "ExpoPushToken[x]", platform: "expo" });
    });
  });

  it("omits the bearer token for web cookie sessions", async () => {
    await markAllServerInAppRead("cookie");
    expect(mockApiFetch).toHaveBeenCalledWith(expect.anything(), {});
  });
});

describe("resolveInAppOpenTarget", () => {
  const external = (externalUrl: unknown) =>
    buildInAppNotification({
      route: "/ignored",
      routeData: { action: "open_external_url", externalUrl },
    });

  it.each([
    [
      "an allow-listed external URL",
      external(` ${OFFICIAL_APP_WEB_ORIGIN}/news `),
      { type: "external", value: `${OFFICIAL_APP_WEB_ORIGIN}/news` },
    ],
    ["a non-allow-listed external URL", external("https://evil.example/x"), { type: "none" }],
    ["a non-string external URL", external(5), { type: "none" }],
    [
      "an in-app route",
      buildInAppNotification({ route: "/qibla" }),
      { type: "route", value: "/qibla" },
    ],
    [
      "a routeData href",
      buildInAppNotification({ routeData: { href: " /dua " } }),
      { type: "route", value: "/dua" },
    ],
    ["a non-string href", buildInAppNotification({ routeData: { href: 1 } }), { type: "none" }],
    ["no target", buildInAppNotification(), { type: "none" }],
    [
      "an allow-listed broadcast screen",
      buildInAppNotification({
        kind: "admin_announcement",
        broadcastId: 7,
        route: "/dua",
        routeData: { broadcastId: 7, href: "/dua" },
      }),
      { type: "route", value: "/dua" },
    ],
    [
      "a broadcast route outside the screen allowlist",
      buildInAppNotification({ kind: "admin_announcement", route: "/settings/delete-account" }),
      { type: "none" },
    ],
    [
      "a broadcast href outside the screen allowlist",
      buildInAppNotification({ routeData: { broadcastId: 7, href: "/qibla" } }),
      { type: "none" },
    ],
    [
      "a broadcast id with an unlisted route",
      buildInAppNotification({ broadcastId: 3, route: "/qibla" }),
      { type: "none" },
    ],
  ])("resolves %s", (_label, item, expected) => {
    expect(resolveInAppOpenTarget(item)).toEqual(expected);
  });

  // MOB-SEC-14: inbox rows go through the same `toInAppPath` check as push taps.
  it.each([
    "https://evil.example/phish",
    "//evil.example/x",
    "javascript:alert(1)",
    "/\\evil.example",
    "/ok\u0000",
    "relative/path",
  ])("refuses the non-in-app route %j", (route) => {
    expect(resolveInAppOpenTarget(buildInAppNotification({ route }))).toEqual({ type: "none" });
    expect(resolveInAppOpenTarget(buildInAppNotification({ routeData: { href: route } }))).toEqual({
      type: "none",
    });
  });
});

// D87: every screen the admin console can link a broadcast to must open, and must
// exist as an Expo Router route (route groups like `(tabs)` are not in the URL).
describe("broadcast internal screens", () => {
  const APP_DIR = join(__dirname, "..", "app");
  const groups = readdirSync(APP_DIR).filter((name) => /^\(.+\)$/.test(name));

  function routeFileExists(screen: string): boolean {
    const segments = screen.split("/").filter(Boolean);
    const bases = [APP_DIR, ...groups.map((group) => join(APP_DIR, group))];
    return bases.some((base) => {
      const dir = join(base, ...segments);
      return (
        (segments.length > 0 && existsSync(`${dir}.tsx`)) || existsSync(join(dir, "index.tsx"))
      );
    });
  }

  it.each(ADMIN_BROADCAST_INTERNAL_SCREENS)("opens %s from a broadcast row", (screen) => {
    const item = buildInAppNotification({ kind: "admin_announcement", route: screen });
    expect(resolveInAppOpenTarget(item)).toEqual({ type: "route", value: screen });
  });

  it.each(ADMIN_BROADCAST_INTERNAL_SCREENS)("%s is a real app route", (screen) => {
    expect(routeFileExists(screen)).toBe(true);
  });

  it("still refuses a screen outside the allowlist", () => {
    const item = buildInAppNotification({ kind: "admin_announcement", route: "/journal" });
    expect(resolveInAppOpenTarget(item)).toEqual({ type: "none" });
  });
});
