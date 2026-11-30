import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getApiInFlightCount, setAppReloadInProgress } from "./cloud-api-gate";
import {
  ApiError,
  apiFetch,
  DEFAULT_API_TIMEOUT_MS,
  DEFAULT_API_UPLOAD_TIMEOUT_MS,
  isApiConnectivityError,
  isCredentialEndpoint,
  serializeQueryParams,
  setTokenRefresher,
} from "./mutator";
import { WEB_COOKIE_SESSION_TOKEN } from "./web-cookie-session";

const BASE = "https://api.munibtracker.app/api/v1";

type FetchArgs = [string, RequestInit];

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

/** Installs a fetch double answering `replies` in order (an Error rejects). */
function stubFetch(...replies: Array<Response | Error | (() => Promise<Response>)>) {
  let call = 0;
  const mock = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => {
    const reply = replies[Math.min(call++, replies.length - 1)];
    if (reply instanceof Error) throw reply;
    if (typeof reply === "function") return reply();
    if (!reply) throw new Error("no reply configured");
    return reply;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** A fetch that only settles when its signal aborts (like a real stalled request). */
function stubHangingFetch({ honourSignal = true } = {}) {
  const mock = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        if (!honourSignal) return;
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("This operation was aborted");
          error.name = "AbortError";
          reject(error);
        });
      }),
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

const callArgs = (mock: ReturnType<typeof vi.fn>, index = 0) =>
  mock.mock.calls[index] as unknown as FetchArgs;

beforeEach(() => {
  vi.stubEnv("EXPO_PUBLIC_API_URL", BASE);
  vi.stubEnv("NEXT_PUBLIC_API_URL", "");
});

afterEach(() => {
  // Every path — success, HTTP error, timeout, abort — must release its slot.
  expect(getApiInFlightCount()).toBe(0);
  setTokenRefresher(null);
  setAppReloadInProgress(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("apiFetch — success bodies", () => {
  it("returns parsed JSON and resolves the URL against the API base", async () => {
    const fetchMock = stubFetch(json({ userId: "u1" }));
    await expect(apiFetch({ url: "/api/v1/auth/me", method: "GET" })).resolves.toEqual({
      userId: "u1",
    });
    expect(callArgs(fetchMock)[0]).toBe(`${BASE}/auth/me`);
  });

  it.each([
    ["204 No Content", new Response(null, { status: 204 })],
    ["an empty 200 body", new Response("", { status: 200 })],
  ])("resolves undefined for %s", async (_label, response) => {
    stubFetch(response);
    await expect(apiFetch({ url: "/x", method: "POST" })).resolves.toBeUndefined();
  });

  it("rejects a non-JSON 2xx (captive portal page) instead of resolving undefined as T", async () => {
    const html = "<html><body>Sign in to the Wi-Fi</body></html>";
    stubFetch(new Response(html, { status: 200, headers: { "content-type": "text/html" } }));
    const error = await apiFetch({ url: "/auth/me", method: "GET" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "invalid_response", status: 200, body: html });
  });
});

describe("apiFetch — error normalisation", () => {
  it("joins class-validator message arrays readably and keeps each message", async () => {
    const body = {
      message: ["email must be an email", "password too short"],
      error: "Bad Request",
      statusCode: 400,
    };
    stubFetch(json(body, { status: 400 }));
    const error = (await apiFetch({ url: "/x", method: "POST" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe("email must be an email; password too short");
    expect(error.messages).toEqual(["email must be an email", "password too short"]);
    expect(error).toMatchObject({ status: 400, kind: "http", body });
  });

  it("keeps a plain string message", async () => {
    stubFetch(json({ message: "Circle not found" }, { status: 404 }));
    await expect(apiFetch({ url: "/x", method: "GET" })).rejects.toMatchObject({
      message: "Circle not found",
      messages: ["Circle not found"],
      status: 404,
      kind: "http",
    });
  });

  it("keeps the real status and raw text of a non-JSON error page", async () => {
    const html = "<html>502 Bad Gateway</html>";
    stubFetch(new Response(html, { status: 502, headers: { "content-type": "text/html" } }));
    await expect(apiFetch({ url: "/x", method: "GET" })).rejects.toMatchObject({
      message: "Request failed with status 502",
      status: 502,
      kind: "http",
      body: html,
    });
  });

  it("wraps a network failure in an ApiError (status 0, kind network) keeping the message", async () => {
    const cause = new TypeError("Network request failed");
    stubFetch(cause);
    const error = (await apiFetch({ url: "/x", method: "GET" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, kind: "network", message: "Network request failed" });
    expect(error.cause).toBe(cause);
    expect(isApiConnectivityError(error)).toBe(true);
  });

  it("keeps the old constructor shape for hand-built errors", () => {
    const error = new ApiError("x", 503, { code: "DOWN" });
    expect(error).toMatchObject({ name: "ApiError", status: 503, kind: "http", messages: ["x"] });
    expect(new ApiError("offline", 0).kind).toBe("network");
    expect(isApiConnectivityError(error)).toBe(false);
  });
});

describe("apiFetch — timeout and abort", () => {
  it("times out a stalled request with an ApiError of kind timeout", async () => {
    stubHangingFetch();
    const error = (await apiFetch({ url: "/sync", method: "GET" }, { timeoutMs: 20 }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, kind: "timeout" });
    expect(isApiConnectivityError(error)).toBe(true);
  });

  it("still settles when the fetch implementation ignores abort signals", async () => {
    stubHangingFetch({ honourSignal: false });
    await expect(
      apiFetch({ url: "/sync", method: "GET" }, { timeoutMs: 20 }),
    ).rejects.toMatchObject({ kind: "timeout" });
  });

  it("applies the default timeout when none is given", async () => {
    vi.useFakeTimers();
    stubHangingFetch();
    const pending = apiFetch({ url: "/sync", method: "GET" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS - 1);
    expect(getApiInFlightCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toMatchObject({ kind: "timeout" });
  });

  it("gives multipart uploads the longer upload timeout", async () => {
    vi.useFakeTimers();
    stubHangingFetch();
    const form = new FormData();
    form.append("file", new Blob(["x"]), "x.jpg");
    const pending = apiFetch({ url: "/user-media", method: "POST", body: form }).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 1);
    expect(getApiInFlightCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(DEFAULT_API_UPLOAD_TIMEOUT_MS - DEFAULT_API_TIMEOUT_MS);
    await expect(pending).resolves.toMatchObject({ kind: "timeout" });
  });

  it("honours the caller's options.signal (it used to be overridden by config.signal)", async () => {
    const fetchMock = stubHangingFetch();
    const controller = new AbortController();
    const pending = apiFetch({ url: "/x", method: "GET" }, { signal: controller.signal }).catch(
      (e: unknown) => e,
    );
    const sent = callArgs(fetchMock)[1].signal;
    expect(sent?.aborted).toBe(false);
    controller.abort();
    const error = (await pending) as Error;
    expect(sent?.aborted).toBe(true);
    // A cancellation is not an API failure — it is rethrown as-is.
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.name).toBe("AbortError");
  });

  it("also honours Orval's config.signal", async () => {
    stubHangingFetch();
    const controller = new AbortController();
    const pending = apiFetch({ url: "/x", method: "GET", signal: controller.signal }).catch(
      (e: unknown) => e,
    );
    controller.abort();
    await expect(pending).resolves.toMatchObject({ name: "AbortError" });
  });

  it("rejects at once for an already-aborted signal", async () => {
    stubHangingFetch();
    const controller = new AbortController();
    controller.abort();
    const error = await apiFetch({ url: "/x", method: "GET" }, { signal: controller.signal }).catch(
      (e: unknown) => e,
    );
    expect(error).not.toBeInstanceOf(ApiError);
  });
});

describe("apiFetch — 401 refresh", () => {
  function stubWebRuntime() {
    vi.stubGlobal("document", {});
  }

  it.each([
    "/auth/oauth/google",
    "/auth/google/oauth",
    "/auth/google",
    "/auth/apple",
    "/auth/apple/oauth",
    "/auth/guest",
    "/auth/tv/pairing",
  ])("never refreshes on a 401 from the credential endpoint %s (web)", async (url) => {
    stubWebRuntime();
    const refresher = vi.fn(async () => WEB_COOKIE_SESSION_TOKEN);
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({ message: "Invalid provider token" }, { status: 401 }));
    await expect(apiFetch({ url, method: "POST", body: "{}" })).rejects.toMatchObject({
      status: 401,
    });
    expect(refresher).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still refreshes session endpoints under /auth (tv pairing claim, me)", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({ message: "expired" }, { status: 401 }), json({ ok: true }));
    await apiFetch({ url: "/auth/tv/pairing/claim", method: "POST" }, { accessToken: "stale" });
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((callArgs(fetchMock, 1)[1].headers as Record<string, string>).Authorization).toBe(
      "Bearer fresh",
    );
  });

  it("lets a caller force the refresh with skipAuthRefresh: false", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    stubFetch(json({}, { status: 401 }), json({ ok: true }));
    await apiFetch(
      { url: "/auth/guest", method: "POST" },
      { accessToken: "a", skipAuthRefresh: false },
    );
    expect(refresher).toHaveBeenCalledTimes(1);
  });

  it("does not refresh a native request that carried no session", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({}, { status: 401 }));
    await expect(apiFetch({ url: "/circles", method: "GET" })).rejects.toMatchObject({
      status: 401,
    });
    expect(refresher).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refreshes a web cookie session (no Bearer) and retries without Authorization", async () => {
    stubWebRuntime();
    setTokenRefresher(async () => WEB_COOKIE_SESSION_TOKEN);
    const fetchMock = stubFetch(json({}, { status: 401 }), json({ ok: true }));
    await expect(apiFetch({ url: "/circles", method: "GET" })).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      (callArgs(fetchMock, 1)[1].headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });
});

describe("apiFetch — gate and params", () => {
  it("throws ApiBlockedError during an app reload without calling fetch", async () => {
    const fetchMock = stubFetch(json({}));
    setAppReloadInProgress(true);
    await expect(apiFetch({ url: "/x", method: "GET" })).rejects.toMatchObject({
      name: "ApiBlockedError",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("serialises array params as repeated keys and dates as ISO strings", async () => {
    const fetchMock = stubFetch(json({}));
    await apiFetch({
      url: "/sync",
      method: "GET",
      params: {
        entity: ["prayer", "qaza"],
        since: new Date(Date.UTC(2026, 10, 30, 8, 0, 0)),
        skip: null,
        limit: 5,
      },
    });
    expect(callArgs(fetchMock)[0]).toBe(
      `${BASE}/sync?entity=prayer&entity=qaza&since=2026-11-30T08%3A00%3A00.000Z&limit=5`,
    );
  });
});

describe("serializeQueryParams", () => {
  it("drops null / undefined (also inside arrays) and JSON-encodes objects", () => {
    expect(serializeQueryParams({ a: undefined, b: [1, null, 2], c: { x: 1 }, d: true })).toBe(
      "b=1&b=2&c=%7B%22x%22%3A1%7D&d=true",
    );
  });
});

describe("isCredentialEndpoint", () => {
  it.each([
    [`${BASE}/auth/guest`, true],
    [`${BASE}/auth/refresh/`, true],
    [`${BASE}/auth/logout`, true],
    [`${BASE}/auth/oauth/facebook`, true],
    [`${BASE}/auth/apple/oauth/session`, true],
    [`${BASE}/auth/tv/pairing/ABC123?x=1`, true],
    [`${BASE}/auth/tv/pairing/claim`, false],
    [`${BASE}/auth/me`, false],
    [`${BASE}/auth/link`, false],
    [`${BASE}/auth/delete-account`, false],
    [`${BASE}/circles`, false],
  ])("%s -> %s", (url, expected) => {
    expect(isCredentialEndpoint(url)).toBe(expected);
  });
});
