import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createExpoPushSender,
  EXPO_RECEIPTS_PER_REQUEST,
  EXPO_RECEIPTS_URL,
  fetchExpoPushReceipts,
  isDeviceNotRegisteredReceipt,
  isValidExpoPushToken,
} from "./expo.js";

const TOKEN = "ExponentPushToken[abc_123]";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Stubs `fetch` with one outcome and returns a sender bound to it. */
function setup(outcome: Response | Error | string = jsonResponse({ data: { status: "ok" } })) {
  const fetchMock =
    outcome instanceof Response
      ? vi.fn().mockResolvedValue(outcome)
      : vi.fn().mockRejectedValue(outcome);
  vi.stubGlobal("fetch", fetchMock);
  const send = (token = TOKEN, payload = JSON.stringify({ phase: "markSalah" })) =>
    createExpoPushSender().send(token, payload);
  return { fetchMock, send };
}

const ticketError = (ticket: Record<string, unknown>) =>
  jsonResponse({ data: { status: "error", ...ticket } });

describe("isValidExpoPushToken", () => {
  it.each([
    ["ExponentPushToken[abc_123]", true],
    ["ExpoPushToken[abc-123]", true],
    [" ExponentPushToken[abc] ", true],
    ["native-device-token", false],
  ])("%s -> %s", (token, valid) => {
    expect(isValidExpoPushToken(token)).toBe(valid);
  });
});

describe("Expo surface push", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a silent high-priority data notification", async () => {
    const { fetchMock, send } = setup();

    await expect(send()).resolves.toEqual({ ok: true });

    const request = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(request.title).toBeUndefined();
    expect(request.priority).toBe("high");
    expect(request.data.type).toBe("salah_surface_phase");
  });

  it("rejects invalid tokens without calling fetch", async () => {
    const { fetchMock, send } = setup();

    await expect(send("bad-token")).resolves.toEqual({
      ok: false,
      reason: "Invalid Expo push token",
      retryable: false,
      invalidateToken: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects malformed payload JSON without calling fetch", async () => {
    const { fetchMock, send } = setup();

    await expect(send(TOKEN, "{not json")).resolves.toEqual({
      ok: false,
      reason: "Malformed Expo surface payload",
      retryable: false,
      invalidateToken: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([429, 503])("treats HTTP %i as transient", async (status) => {
    const { send } = setup(jsonResponse({}, status));

    await expect(send()).resolves.toEqual({
      ok: false,
      status,
      reason: `Transient Expo Push failure (${status})`,
      retryable: true,
      invalidateToken: false,
    });
  });

  it("treats other non-2xx statuses as permanent rejections", async () => {
    const { send } = setup(jsonResponse({}, 400));

    await expect(send()).resolves.toEqual({
      ok: false,
      status: 400,
      reason: "Expo Push rejected request (400)",
      retryable: false,
      invalidateToken: false,
    });
  });

  it("succeeds with an array ticket", async () => {
    const { send } = setup(jsonResponse({ data: [{ status: "ok" }] }));

    await expect(send()).resolves.toEqual({ ok: true });
  });

  it("returns the ticket id for the later receipt check", async () => {
    const { send } = setup(jsonResponse({ data: { status: "ok", id: "ticket-1" } }));

    await expect(send()).resolves.toEqual({ ok: true, ticketId: "ticket-1" });
  });

  it("treats a missing ticket as a retryable failure, not a success (JOB-6)", async () => {
    const { send } = setup(jsonResponse({}));

    await expect(send()).resolves.toEqual({
      ok: false,
      reason: "Missing Expo Push ticket",
      retryable: true,
      invalidateToken: false,
    });
  });

  it.each([
    [
      "DeviceNotRegistered with message",
      { message: "Device not registered", details: { error: "DeviceNotRegistered" } },
      { reason: "Device not registered", retryable: false, invalidateToken: true },
    ],
    [
      "DeviceNotRegistered without message",
      { details: { error: "DeviceNotRegistered" } },
      { reason: "DeviceNotRegistered", retryable: false, invalidateToken: true },
    ],
    [
      "MessageRateExceeded",
      { message: "Slow down", details: { error: "MessageRateExceeded" } },
      { reason: "Slow down", retryable: true, invalidateToken: false },
    ],
    [
      "another error code",
      { details: { error: "MessageTooBig" } },
      { reason: "MessageTooBig", retryable: false, invalidateToken: false },
    ],
    [
      "no details",
      {},
      { reason: "Expo Push ticket failed", retryable: false, invalidateToken: false },
    ],
  ])("maps a %s ticket error", async (_label, ticket, expected) => {
    const { send } = setup(ticketError(ticket));

    await expect(send()).resolves.toEqual({ ok: false, ...expected });
  });

  it.each([
    [new Error("ECONNRESET"), "ECONNRESET"],
    ["boom", "Expo Push network error"],
  ])("returns a retryable failure when fetch rejects with %s", async (error, reason) => {
    const { send } = setup(error);

    await expect(send()).resolves.toEqual({
      ok: false,
      reason,
      retryable: true,
      invalidateToken: false,
    });
  });
});

/** A fetch double that never answers until its AbortSignal fires. */
function hangingFetch() {
  return vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
}

describe("Expo request timeouts (JOB-3)", () => {
  it("aborts a hung send at the deadline and reports a retryable failure", async () => {
    const fetchImpl = hangingFetch();
    const sender = createExpoPushSender({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 5,
    });

    await expect(sender.send(TOKEN, "{}")).resolves.toEqual({
      ok: false,
      reason: "Expo Push request timed out",
      retryable: true,
      invalidateToken: false,
    });
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes a deadline signal on the default sender", async () => {
    const { fetchMock, send } = setup();

    await send();

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("fetchExpoPushReceipts (JOB-6)", () => {
  it("returns the receipts Expo has, keyed by ticket id", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: {
          a: { status: "ok" },
          b: { status: "error", details: { error: "DeviceNotRegistered" } },
        },
      }),
    );

    const receipts = await fetchExpoPushReceipts(["a", "b", "pending"], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect([...receipts.keys()]).toEqual(["a", "b"]);
    expect(isDeviceNotRegisteredReceipt(receipts.get("b"))).toBe(true);
    expect(isDeviceNotRegisteredReceipt(receipts.get("a"))).toBe(false);
    expect(isDeviceNotRegisteredReceipt(undefined)).toBe(false);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(EXPO_RECEIPTS_URL);
    expect(JSON.parse(String(init.body))).toEqual({ ids: ["a", "b", "pending"] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("chunks requests at the Expo id limit", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: {} }));
    const ids = Array.from({ length: EXPO_RECEIPTS_PER_REQUEST + 1 }, (_, i) => `t${i}`);

    await fetchExpoPushReceipts(ids, { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("throws on an HTTP failure so the tickets are retried next tick", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 503));

    await expect(
      fetchExpoPushReceipts(["a"], { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow("Expo receipts request failed (503)");
  });

  it("times out a hung receipts request", async () => {
    await expect(
      fetchExpoPushReceipts(["a"], {
        fetchImpl: hangingFetch() as unknown as typeof fetch,
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
