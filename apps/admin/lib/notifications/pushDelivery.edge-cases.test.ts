import { EXPO_PUSH_CHUNK_SIZE, IN_APP_PUSH_DATA_KEYS } from "@munib-tracker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendNotification, setVapidDetails } from "web-push";
import {
  PUSH_REQUEST_TIMEOUT_MS,
  type PushTargetRow,
  PushTimeoutError,
  sendBroadcastPush,
  webPushAvailable,
} from "./pushDelivery";

vi.mock("web-push", () => ({ sendNotification: vi.fn(), setVapidDetails: vi.fn() }));

const PAYLOAD = { title: "Hi", body: "There", collapseId: "admin-broadcast-x" };
const FCM = "https://fcm.googleapis.com/fcm/send/abc";

function webRow(endpoint = FCM, userId = "u1"): PushTargetRow {
  return {
    userId,
    platform: "web",
    token: JSON.stringify({ endpoint, keys: { p256dh: "p256dh-key", auth: "auth-key" } }),
  };
}

function expoRow(n: number): PushTargetRow {
  return { userId: `u${n}`, platform: "ios", token: `ExponentPushToken[token-${n}]` };
}

function stubExpo(handler: (messages: Record<string, unknown>[]) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    handler(JSON.parse(String(init?.body)) as Record<string, unknown>[]),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const okTickets = (messages: unknown[]) =>
  new Response(
    JSON.stringify({ data: messages.map((_, i) => ({ status: "ok", id: `ticket-${i}` })) }),
  );

beforeEach(() => {
  vi.stubEnv("VAPID_PUBLIC_KEY", "public");
  vi.stubEnv("VAPID_PRIVATE_KEY", "private");
  vi.stubEnv("VAPID_SUBJECT", "");
  vi.mocked(sendNotification).mockReset();
  vi.mocked(sendNotification).mockResolvedValue({} as never);
  vi.mocked(setVapidDetails).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sendBroadcastPush — inputs", () => {
  it("returns zeroed stats and sends nothing for an empty batch", async () => {
    const fetchMock = stubExpo(okTickets);
    await expect(sendBroadcastPush([], PAYLOAD)).resolves.toEqual({
      expoSent: 0,
      webSent: 0,
      failed: 0,
      timedOut: 0,
      invalidTokens: [],
      expoTickets: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("counts malformed Expo tokens and unparsable web subscriptions as failed without sending them", async () => {
    const fetchMock = stubExpo(okTickets);
    const stats = await sendBroadcastPush(
      [
        { userId: "u1", platform: "android", token: "not-an-expo-token" },
        { userId: "u2", platform: "web", token: "{not json" },
        { userId: "u3", platform: "web", token: JSON.stringify({ endpoint: FCM }) },
      ],
      PAYLOAD,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ expoSent: 0, webSent: 0, failed: 3, timedOut: 0 });
  });
});

describe("sendBroadcastPush — Expo", () => {
  it("builds one message per token with the in-app id, subtitle and collapse id", async () => {
    let sent: Record<string, unknown>[] = [];
    stubExpo((messages) => {
      sent = messages;
      return okTickets(messages);
    });
    await sendBroadcastPush([expoRow(1), expoRow(2)], {
      ...PAYLOAD,
      subtitle: "Sub",
      routeData: { screen: "quran" },
      inAppIdsByUserId: new Map([["u1", 501]]),
    });
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      to: "ExponentPushToken[token-1]",
      title: "Hi",
      body: "There",
      subtitle: "Sub",
      collapseId: "admin-broadcast-x",
      tag: "admin-broadcast-x",
      data: {
        screen: "quran",
        [IN_APP_PUSH_DATA_KEYS.serverId]: 501,
        [IN_APP_PUSH_DATA_KEYS.kind]: "admin_announcement",
      },
    });
    // No inbox row for u2: route data only, no server id.
    expect(sent[1]?.data).toEqual({ screen: "quran" });
  });

  it("omits the subtitle when the payload has none", async () => {
    let sent: Record<string, unknown>[] = [];
    stubExpo((messages) => {
      sent = messages;
      return okTickets(messages);
    });
    await sendBroadcastPush([expoRow(1)], PAYLOAD);
    expect(sent[0]).not.toHaveProperty("subtitle");
    expect(sent[0]?.data).toEqual({});
  });

  it("counts the whole chunk as failed (not timed out) on an HTTP error", async () => {
    stubExpo(() => new Response("ExponentPushToken[token-1] rejected", { status: 500 }));
    const stats = await sendBroadcastPush([expoRow(1), expoRow(2)], PAYLOAD);
    expect(stats).toMatchObject({ expoSent: 0, failed: 2, timedOut: 0, invalidTokens: [] });
  });

  it("counts a network error as failed and an AbortError / PushTimeoutError as timed out", async () => {
    stubExpo(() => Promise.reject(new TypeError("fetch failed")));
    await expect(sendBroadcastPush([expoRow(1)], PAYLOAD)).resolves.toMatchObject({
      failed: 1,
      timedOut: 0,
    });

    stubExpo(() => Promise.reject(new DOMException("aborted", "AbortError")));
    await expect(sendBroadcastPush([expoRow(1)], PAYLOAD)).resolves.toMatchObject({
      failed: 1,
      timedOut: 1,
    });

    stubExpo(() => Promise.reject(new PushTimeoutError()));
    await expect(sendBroadcastPush([expoRow(1)], PAYLOAD)).resolves.toMatchObject({
      failed: 1,
      timedOut: 1,
    });
  });

  it("treats a 2xx body without tickets as every message failed", async () => {
    stubExpo(() => new Response(JSON.stringify({ errors: [] })));
    await expect(sendBroadcastPush([expoRow(1), expoRow(2)], PAYLOAD)).resolves.toMatchObject({
      expoSent: 0,
      failed: 2,
    });
  });

  it("keeps only plausible ticket ids for the receipt check", async () => {
    stubExpo(
      () =>
        new Response(
          JSON.stringify({
            data: [
              { status: "ok", id: "x".repeat(65) },
              { status: "ok" },
              { status: "ok", id: "t3" },
              { status: "error", details: { error: "MessageRateExceeded" } },
            ],
          }),
        ),
    );
    const stats = await sendBroadcastPush(
      [expoRow(1), expoRow(2), expoRow(3), expoRow(4)],
      PAYLOAD,
    );
    expect(stats).toMatchObject({ expoSent: 3, failed: 1 });
    expect(stats.expoTickets).toEqual([{ token: "ExponentPushToken[token-3]", ticketId: "t3" }]);
    // Only DeviceNotRegistered prunes a token.
    expect(stats.invalidTokens).toEqual([]);
  });

  it("sends Expo in chunks and stops starting chunks once the deadline is near", async () => {
    let clock = 0;
    const fetchMock = stubExpo((messages) => {
      clock += 9_500; // the first chunk eats most of the budget
      return okTickets(messages);
    });
    const rows = Array.from({ length: EXPO_PUSH_CHUNK_SIZE + 5 }, (_, i) => expoRow(i));
    const stats = await sendBroadcastPush(rows, PAYLOAD, {
      deadlineAt: 10_000,
      now: () => clock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(stats).toMatchObject({
      expoSent: EXPO_PUSH_CHUNK_SIZE,
      failed: 5,
      timedOut: 5,
    });
  });
});

describe("sendBroadcastPush — Web Push", () => {
  it("passes the smaller of the request timeout and the remaining batch budget", async () => {
    await sendBroadcastPush([webRow()], PAYLOAD, { deadlineAt: 5_000, now: () => 1_000 });
    expect(vi.mocked(sendNotification).mock.calls[0]?.[2]).toMatchObject({
      TTL: 86400,
      timeout: 4_000,
    });

    vi.mocked(sendNotification).mockClear();
    await sendBroadcastPush([webRow()], PAYLOAD);
    expect(vi.mocked(sendNotification).mock.calls[0]?.[2]).toMatchObject({
      timeout: PUSH_REQUEST_TIMEOUT_MS,
    });
  });

  it("signs with the trimmed VAPID keys and the default subject, and carries the in-app id", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "  public  ");
    await sendBroadcastPush([webRow(FCM, "u7")], {
      ...PAYLOAD,
      subtitle: "Sub",
      inAppIdsByUserId: new Map([["u7", 88]]),
    });
    expect(setVapidDetails).toHaveBeenCalledWith(
      expect.stringMatching(/^mailto:/),
      "public",
      "private",
    );
    const body = JSON.parse(String(vi.mocked(sendNotification).mock.calls[0]?.[1]));
    expect(body).toMatchObject({
      title: "Hi",
      subtitle: "Sub",
      tag: "admin-broadcast-x",
      data: { [IN_APP_PUSH_DATA_KEYS.serverId]: 88 },
    });
  });

  it("flags 404/410 endpoints as gone, other provider errors as plain failures", async () => {
    const gone = webRow("https://fcm.googleapis.com/fcm/send/gone", "u1");
    const expired = webRow("https://fcm.googleapis.com/fcm/send/expired", "u2");
    const throttled = webRow("https://fcm.googleapis.com/fcm/send/busy", "u3");
    const weird = webRow("https://fcm.googleapis.com/fcm/send/weird", "u4");
    vi.mocked(sendNotification).mockImplementation(async (sub) => {
      if (sub.endpoint.endsWith("gone"))
        throw Object.assign(new Error("Gone"), { statusCode: 410 });
      if (sub.endpoint.endsWith("expired")) throw { statusCode: 404 };
      if (sub.endpoint.endsWith("busy"))
        throw Object.assign(new Error("timed out?"), { statusCode: 429 });
      throw "boom";
    });
    const stats = await sendBroadcastPush([gone, expired, throttled, weird], PAYLOAD);
    expect(stats).toMatchObject({ webSent: 0, failed: 4, timedOut: 0 });
    expect(stats.invalidTokens).toEqual([gone.token, expired.token]);
  });

  it("fails the remaining web jobs if the VAPID keys disappear mid-batch", async () => {
    vi.mocked(sendNotification).mockImplementationOnce(async () => {
      vi.stubEnv("VAPID_PUBLIC_KEY", "");
      return {} as never;
    });
    // More jobs than the send concurrency, so later jobs start after the keys are gone.
    const rows = Array.from({ length: 12 }, (_, i) => webRow(FCM, `u${i}`));
    const stats = await sendBroadcastPush(rows, PAYLOAD);
    expect(stats.webSent + stats.failed).toBe(12);
    expect(stats.failed).toBeGreaterThan(0);
    expect(stats.timedOut).toBe(0);
    expect(vi.mocked(sendNotification).mock.calls.length).toBe(stats.webSent);
  });

  it("fails every web job without sending when VAPID keys are missing or blank", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "   ");
    expect(webPushAvailable()).toBe(false);
    const stats = await sendBroadcastPush([webRow(), webRow(FCM, "u2")], PAYLOAD);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ webSent: 0, failed: 2 });

    vi.stubEnv("VAPID_PRIVATE_KEY", "private");
    expect(webPushAvailable()).toBe(true);
  });
});
