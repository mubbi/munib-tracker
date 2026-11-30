import { OFFICIAL_SUPPORT_EMAIL } from "@munib-tracker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendNotification } from "web-push";
import { type PushTargetRow, resolveVapidSubject, sendBroadcastPush } from "./pushDelivery";

vi.mock("web-push", () => ({ sendNotification: vi.fn(), setVapidDetails: vi.fn() }));

const PAYLOAD = { title: "Hi", body: "There", collapseId: "admin-broadcast-x" };

function webRow(endpoint: string, userId = "u1"): PushTargetRow {
  return {
    userId,
    platform: "web",
    token: JSON.stringify({ endpoint, keys: { p256dh: "p256dh-key", auth: "auth-key" } }),
  };
}

function expoRow(n: number): PushTargetRow {
  return { userId: `u${n}`, platform: "expo", token: `ExponentPushToken[token-${n}]` };
}

describe("resolveVapidSubject", () => {
  it("uses VAPID_SUBJECT when set", () => {
    expect(resolveVapidSubject("  https://munibtracker.app ")).toBe("https://munibtracker.app");
  });

  it("falls back to the official support email", () => {
    expect(resolveVapidSubject(undefined)).toBe(`mailto:${OFFICIAL_SUPPORT_EMAIL}`);
    expect(resolveVapidSubject("   ")).toBe(`mailto:${OFFICIAL_SUPPORT_EMAIL}`);
  });
});

describe("sendBroadcastPush", () => {
  beforeEach(() => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "public");
    vi.stubEnv("VAPID_PRIVATE_KEY", "private");
    vi.mocked(sendNotification).mockReset();
    vi.mocked(sendNotification).mockResolvedValue({} as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("never POSTs to a web push endpoint outside the push-service allowlist (SSRF)", async () => {
    const stats = await sendBroadcastPush(
      [
        webRow("https://169.254.169.254/latest/meta-data", "u1"),
        webRow("https://internal.example.com/push", "u2"),
        webRow("https://fcm.googleapis.com:8443/fcm/send/abc", "u3"),
        webRow("https://fcm.googleapis.com/fcm/send/abc", "u4"),
      ],
      PAYLOAD,
    );
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendNotification).mock.calls[0]?.[0]).toMatchObject({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    });
    expect(stats).toMatchObject({ webSent: 1, failed: 3 });
  });

  it("passes a timeout to every web push and counts a socket timeout as timed out", async () => {
    vi.mocked(sendNotification).mockRejectedValueOnce(new Error("Socket timeout"));
    const stats = await sendBroadcastPush(
      [webRow("https://fcm.googleapis.com/fcm/send/a")],
      PAYLOAD,
      { requestTimeoutMs: 1234 },
    );
    expect(vi.mocked(sendNotification).mock.calls[0]?.[2]).toMatchObject({ timeout: 1234 });
    expect(stats).toMatchObject({ webSent: 0, failed: 1, timedOut: 1 });
  });

  it("aborts a hung Expo request and counts the chunk as timed out, not resent", async () => {
    const fetchMock = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const stats = await sendBroadcastPush([expoRow(1), expoRow(2)], PAYLOAD, {
      requestTimeoutMs: 20,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(stats).toMatchObject({ expoSent: 0, failed: 2, timedOut: 2 });
  });

  it("starts no provider request after the batch deadline", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const stats = await sendBroadcastPush(
      [expoRow(1), webRow("https://fcm.googleapis.com/fcm/send/a")],
      PAYLOAD,
      { deadlineAt: 1_000, now: () => 1_000 },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ failed: 2, timedOut: 2 });
  });

  it("counts ok Expo tickets and flags DeviceNotRegistered tokens for pruning", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: [
                { status: "ok", id: "t1" },
                { status: "error", details: { error: "DeviceNotRegistered" } },
              ],
            }),
          ),
      ),
    );
    const stats = await sendBroadcastPush([expoRow(1), expoRow(2)], PAYLOAD);
    expect(stats).toMatchObject({ expoSent: 1, failed: 1, timedOut: 0 });
    expect(stats.invalidTokens).toEqual(["ExponentPushToken[token-2]"]);
    // Accepted sends keep their ticket for the API's receipt check.
    expect(stats.expoTickets).toEqual([{ token: "ExponentPushToken[token-1]", ticketId: "t1" }]);
  });

  it("counts a missing Expo ticket as a failure, never a success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [{ status: "ok", id: "t1" }] }))),
    );
    const stats = await sendBroadcastPush([expoRow(1), expoRow(2), expoRow(3)], PAYLOAD);
    expect(stats).toMatchObject({ expoSent: 1, failed: 2 });
  });
});
