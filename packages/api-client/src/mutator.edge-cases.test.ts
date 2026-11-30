import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiBlockedError, getApiInFlightCount, setAppReloadInProgress } from "./cloud-api-gate";
import {
  ApiError,
  apiFetch,
  DEFAULT_API_TIMEOUT_MS,
  DEFAULT_API_UPLOAD_TIMEOUT_MS,
  getRegisteredTokenRefresher,
  isCredentialEndpoint,
  parseRetryAfterMs,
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

const isResponseLike = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !(value instanceof Error) &&
  typeof (value as { status?: unknown }).status === "number";

/** Installs a fetch double answering `replies` in order (a function is called, anything else non-response is thrown). */
function stubFetch(...replies: Array<Response | unknown>) {
  let call = 0;
  const mock = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => {
    const reply = replies[Math.min(call++, replies.length - 1)];
    if (typeof reply === "function") return (reply as () => Promise<Response>)();
    if (reply instanceof Response || isResponseLike(reply)) return reply as Response;
    throw reply;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** A fetch that only settles when its signal aborts. */
function stubHangingFetch() {
  const mock = vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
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
const headersOf = (mock: ReturnType<typeof vi.fn>, index = 0) =>
  callArgs(mock, index)[1].headers as Record<string, string>;

/** A Response-like object for paths a real `Response` cannot take. */
function responseLike(status: number, extra: Record<string, unknown>): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(),
    ...extra,
  } as unknown as Response;
}

beforeEach(() => {
  vi.stubEnv("EXPO_PUBLIC_API_URL", BASE);
  vi.stubEnv("NEXT_PUBLIC_API_URL", "");
});

afterEach(() => {
  // Every path must release its in-flight slot.
  expect(getApiInFlightCount()).toBe(0);
  setTokenRefresher(null);
  setAppReloadInProgress(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("parseRetryAfterMs", () => {
  const now = Date.UTC(2026, 10, 30, 12, 0, 0);

  it.each([null, undefined, ""])("is undefined for %j", (value) => {
    expect(parseRetryAfterMs(value, now)).toBeUndefined();
  });

  it("reads delta-seconds (trimmed)", () => {
    expect(parseRetryAfterMs("120", now)).toBe(120_000);
    expect(parseRetryAfterMs(" 0 ", now)).toBe(0);
  });

  it("reads an HTTP date relative to now, never negative", () => {
    expect(parseRetryAfterMs(new Date(now + 30_000).toUTCString(), now)).toBe(30_000);
    expect(parseRetryAfterMs(new Date(now - 60_000).toUTCString(), now)).toBe(0);
  });

  it("is undefined for text that is neither", () => {
    expect(parseRetryAfterMs("soon", now)).toBeUndefined();
  });
});

describe("apiFetch — Retry-After on errors", () => {
  it("carries Retry-After seconds on a 429", async () => {
    stubFetch(
      json({ message: "Too many requests" }, { status: 429, headers: { "retry-after": "7" } }),
    );
    const error = (await apiFetch({ url: "/sync", method: "POST" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, kind: "http", retryAfterMs: 7000 });
  });

  it("leaves retryAfterMs unset without a usable header", async () => {
    stubFetch(
      json({}, { status: 503 }),
      json({}, { status: 503, headers: { "retry-after": "whenever" } }),
    );
    for (let i = 0; i < 2; i += 1) {
      const error = (await apiFetch({ url: "/x", method: "GET" }).catch(
        (e: unknown) => e,
      )) as ApiError;
      expect(error.status).toBe(503);
      expect(error.retryAfterMs).toBeUndefined();
    }
  });

  it("keeps an explicit retryAfterMs passed to the constructor", () => {
    expect(new ApiError("slow down", 429, undefined, { retryAfterMs: 0 }).retryAfterMs).toBe(0);
  });
});

describe("token refresher registration", () => {
  it("returns the registered refresher and null once cleared", () => {
    const refresher = async () => "t";
    setTokenRefresher(refresher);
    expect(getRegisteredTokenRefresher()).toBe(refresher);
    setTokenRefresher(null);
    expect(getRegisteredTokenRefresher()).toBeNull();
  });
});

describe("isCredentialEndpoint — unparseable URLs", () => {
  it("falls back to stripping the query and hash by hand", () => {
    expect(isCredentialEndpoint("http://[bad/auth/guest")).toBe(true);
    expect(isCredentialEndpoint("http://[bad/auth/logout/?x=1#y")).toBe(true);
    expect(isCredentialEndpoint("http://[bad/auth/me?next=/auth/guest")).toBe(false);
  });

  it("trims long runs of trailing slashes in linear time", () => {
    const slashes = "/".repeat(200_000);
    const started = performance.now();
    expect(isCredentialEndpoint(`http://[bad/auth/guest${slashes}`)).toBe(true);
    expect(isCredentialEndpoint(`http://[bad/x${slashes}a`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("apiFetch — credential endpoints never refresh", () => {
  it("returns the 401 from /auth/refresh even when a caller forces skipAuthRefresh: false", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({ message: "Refresh token reused" }, { status: 401 }));
    await expect(
      apiFetch(
        { url: "/auth/refresh", method: "POST" },
        { accessToken: "stale", skipAuthRefresh: false },
      ),
    ).rejects.toMatchObject({ status: 401, message: "Refresh token reused" });
    expect(refresher).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the 401 when the refresher yields no session", async () => {
    const refresher = vi.fn(async () => null);
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({}, { status: 401 }), json({ ok: true }));
    await expect(
      apiFetch({ url: "/circles", method: "GET" }, { accessToken: "stale" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the refresher hands back the same rejected token", async () => {
    setTokenRefresher(async () => "same");
    const fetchMock = stubFetch(json({}, { status: 401 }), json({ ok: true }));
    await expect(
      apiFetch({ url: "/circles", method: "GET" }, { accessToken: "same" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a cookie session once, never sending the marker as Bearer", async () => {
    setTokenRefresher(async () => WEB_COOKIE_SESSION_TOKEN);
    const fetchMock = stubFetch(json({}, { status: 401 }), json({ ok: true }));
    await expect(
      apiFetch({ url: "/circles", method: "GET" }, { accessToken: WEB_COOKIE_SESSION_TOKEN }),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchMock, 0).Authorization).toBeUndefined();
    expect(headersOf(fetchMock, 1).Authorization).toBeUndefined();
    expect(callArgs(fetchMock, 1)[1].credentials).toBe("include");
  });

  it("does not refresh once an app reload has started", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(async () => {
      setAppReloadInProgress(true);
      return json({}, { status: 401 });
    });
    await expect(
      apiFetch({ url: "/circles", method: "GET" }, { accessToken: "stale" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(refresher).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("passes an ApiError thrown by the refresher through unchanged", async () => {
    const refreshFailure = new ApiError("Refresh failed", 403);
    setTokenRefresher(async () => {
      throw refreshFailure;
    });
    stubFetch(json({}, { status: 401 }));
    await expect(
      apiFetch({ url: "/circles", method: "GET" }, { accessToken: "stale" }),
    ).rejects.toBe(refreshFailure);
  });
});

describe("apiFetch — foreign hosts", () => {
  it("never sends the session or cookies to another origin, and never refreshes for it", async () => {
    const refresher = vi.fn(async () => "fresh");
    setTokenRefresher(refresher);
    const fetchMock = stubFetch(json({}, { status: 401 }));
    await expect(
      apiFetch({ url: "https://cdn.example/data.json", method: "GET" }, { accessToken: "secret" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(callArgs(fetchMock)[0]).toBe("https://cdn.example/data.json");
    expect(callArgs(fetchMock)[1].credentials).toBe("same-origin");
    expect(headersOf(fetchMock).Authorization).toBeUndefined();
    expect(refresher).not.toHaveBeenCalled();
  });

  it("sends the session to an absolute URL on the API origin", async () => {
    const fetchMock = stubFetch(json({ ok: true }));
    await apiFetch({ url: `${BASE}/auth/me`, method: "GET" }, { accessToken: "tok" });
    expect(callArgs(fetchMock)[1].credentials).toBe("include");
    expect(headersOf(fetchMock).Authorization).toBe("Bearer tok");
  });
});

describe("apiFetch — request shaping", () => {
  it("appends params with & when the URL already has a query, and adds nothing for empty params", async () => {
    const fetchMock = stubFetch(async () => json({}));
    await apiFetch({ url: "/sync?full=1", method: "GET", params: { limit: 5 } });
    expect(callArgs(fetchMock, 0)[0]).toBe(`${BASE}/sync?full=1&limit=5`);
    await apiFetch({ url: "/sync", method: "GET", params: { since: null, entity: undefined } });
    expect(callArgs(fetchMock, 1)[0]).toBe(`${BASE}/sync`);
  });

  it("JSON-encodes Orval's data and prefers an explicit body", async () => {
    const fetchMock = stubFetch(async () => json({}));
    await apiFetch({ url: "/x", method: "POST", data: { a: 1 } });
    expect(callArgs(fetchMock, 0)[1].body).toBe('{"a":1}');
    await apiFetch({ url: "/x", method: "POST", body: "raw", data: { a: 1 } });
    expect(callArgs(fetchMock, 1)[1].body).toBe("raw");
    await apiFetch({ url: "/x", method: "POST", data: null });
    expect(callArgs(fetchMock, 2)[1].body).toBeUndefined();
  });

  it("merges Headers instances, header arrays and plain objects (options win)", async () => {
    const fetchMock = stubFetch(async () => json({}));
    await apiFetch(
      { url: "/x", method: "GET", headers: [["X-From-Config", "config"]] },
      { headers: new Headers({ "X-From-Options": "options", "Content-Type": "text/plain" }) },
    );
    expect(headersOf(fetchMock)).toMatchObject({
      "X-From-Config": "config",
      "x-from-options": "options",
      "content-type": "text/plain",
    });
    await apiFetch(
      { url: "/x", method: "GET", headers: { "X-Same": "config" } },
      { headers: { "X-Same": "options" } },
    );
    expect(headersOf(fetchMock, 1)["X-Same"]).toBe("options");
  });

  it("marks web requests with the web client headers", async () => {
    vi.stubGlobal("document", {});
    const fetchMock = stubFetch(json({}));
    await apiFetch({ url: "/x", method: "GET" });
    expect(headersOf(fetchMock)).toMatchObject({
      "x-munib-tracker-client": "web",
      "x-client-platform": "web",
    });
  });

  it("treats a cross-realm FormData (duck-typed) as multipart: no JSON Content-Type", async () => {
    const fetchMock = stubFetch(json({}));
    const foreignForm = { append() {}, [Symbol.toStringTag]: "FormData" };
    await apiFetch(
      {
        url: "/user-media",
        method: "POST",
        body: foreignForm as unknown as BodyInit,
        headers: { "Content-Type": "application/json" },
      },
      { headers: { "content-type": "application/json" } },
    );
    const headers = headersOf(fetchMock);
    expect(headers["Content-Type"]).toBeUndefined();
    expect(headers["content-type"]).toBeUndefined();
    expect(callArgs(fetchMock)[1].body).toBe(foreignForm);
  });

  it("keeps the JSON Content-Type for an object that only looks a bit like FormData", async () => {
    const fetchMock = stubFetch(json({}));
    await apiFetch({
      url: "/x",
      method: "POST",
      body: { append() {} } as unknown as BodyInit,
    });
    expect(headersOf(fetchMock)["Content-Type"]).toBe("application/json");
  });
});

describe("apiFetch — upload timeout for binary bodies", () => {
  it.each([
    ["a Blob", () => new Blob(["x"])],
    ["an ArrayBuffer", () => new ArrayBuffer(4)],
    ["a typed array", () => new Uint8Array([1, 2, 3])],
  ])("gives %s the upload timeout", async (_label, makeBody) => {
    vi.useFakeTimers();
    stubHangingFetch();
    const pending = apiFetch({ url: "/upload", method: "PUT", body: makeBody() }).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS + 1);
    expect(getApiInFlightCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(DEFAULT_API_UPLOAD_TIMEOUT_MS - DEFAULT_API_TIMEOUT_MS);
    await expect(pending).resolves.toMatchObject({ kind: "timeout", status: 0 });
  });

  it("keeps the default timeout for other object bodies", async () => {
    vi.useFakeTimers();
    stubHangingFetch();
    const pending = apiFetch({
      url: "/x",
      method: "POST",
      body: new URLSearchParams({ a: "1" }),
    }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(DEFAULT_API_TIMEOUT_MS);
    await expect(pending).resolves.toMatchObject({ kind: "timeout" });
  });
});

describe("apiFetch — timeout vs caller abort", () => {
  it("a caller abort before the deadline is a cancellation, not a timeout", async () => {
    vi.useFakeTimers();
    stubHangingFetch();
    const controller = new AbortController();
    const pending = apiFetch(
      { url: "/x", method: "GET" },
      { signal: controller.signal, timeoutMs: 1_000 },
    ).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await vi.advanceTimersByTimeAsync(5_000);
    const error = (await pending) as Error;
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.name).toBe("AbortError");
  });

  it("a deadline that fires first is a timeout, and a later caller abort changes nothing", async () => {
    vi.useFakeTimers();
    stubHangingFetch();
    const controller = new AbortController();
    const pending = apiFetch(
      { url: "/x", method: "GET" },
      { signal: controller.signal, timeoutMs: 1_000 },
    ).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    const error = (await pending) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "timeout", message: "Request timed out after 1s" });
  });

  it("rejects with the caller's own abort reason, once, when both signals share it", async () => {
    stubHangingFetch();
    const controller = new AbortController();
    const reason = new Error("user left the screen");
    const pending = apiFetch(
      { url: "/x", method: "GET", signal: controller.signal },
      { signal: controller.signal },
    ).catch((e: unknown) => e);
    controller.abort(reason);
    await expect(pending).resolves.toBe(reason);
  });

  it.each([0, Number.POSITIVE_INFINITY])(
    "timeoutMs %s disables the deadline",
    async (timeoutMs) => {
      vi.useFakeTimers();
      stubHangingFetch();
      const controller = new AbortController();
      const pending = apiFetch(
        { url: "/x", method: "GET" },
        { signal: controller.signal, timeoutMs },
      ).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(DEFAULT_API_UPLOAD_TIMEOUT_MS * 10);
      expect(getApiInFlightCount()).toBe(1);
      controller.abort();
      await expect(pending).resolves.toMatchObject({ name: "AbortError" });
      expect(await pending).not.toBeInstanceOf(ApiError);
    },
  );

  it("uses a generic AbortError when an already-aborted signal has no reason", async () => {
    stubHangingFetch();
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as AbortSignal;
    const error = (await apiFetch({ url: "/x", method: "GET" }, { signal }).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ name: "AbortError", message: "The operation was aborted" });
  });

  it("uses a generic AbortError when a signal aborts later without a reason", async () => {
    stubHangingFetch();
    let onAbort: (() => void) | undefined;
    const removeEventListener = vi.fn();
    const signal = {
      aborted: false,
      reason: undefined,
      addEventListener: (_type: string, listener: () => void) => {
        onAbort = listener;
      },
      removeEventListener,
    } as unknown as AbortSignal;
    const pending = apiFetch({ url: "/x", method: "GET" }, { signal }).catch((e: unknown) => e);
    onAbort?.();
    const error = (await pending) as Error;
    expect(error).not.toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ name: "AbortError", message: "The operation was aborted" });
    // The listener is detached once the request settles.
    expect(removeEventListener).toHaveBeenCalledWith("abort", onAbort);
  });
});

describe("apiFetch — transport failures", () => {
  it("rethrows an ApiBlockedError raised during the request as-is", async () => {
    const blocked = new ApiBlockedError("GET", "/x");
    stubFetch(blocked);
    await expect(apiFetch({ url: "/x", method: "GET" })).rejects.toBe(blocked);
  });

  it.each([
    ["an Error with an empty message", new Error("  ")],
    ["a thrown string", "boom"],
  ])("reports %s as a generic network failure", async (_label, thrown) => {
    stubFetch(thrown);
    const error = (await apiFetch({ url: "/x", method: "GET" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "network", status: 0, message: "Network request failed" });
    expect(error.cause).toBe(thrown);
  });

  it("maps a failed body read to a network ApiError", async () => {
    const cause = new Error("socket hang up");
    stubFetch(responseLike(200, { text: () => Promise.reject(cause) }));
    const error = (await apiFetch({ url: "/x", method: "GET" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: "network", status: 0, message: "socket hang up" });
    expect(error.cause).toBe(cause);
  });

  it("times out a body that never finishes arriving", async () => {
    vi.useFakeTimers();
    stubFetch(responseLike(200, { text: () => new Promise<string>(() => {}) }));
    const pending = apiFetch({ url: "/x", method: "GET" }, { timeoutMs: 2_000 }).catch(
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pending).resolves.toMatchObject({ kind: "timeout", status: 0 });
  });
});

describe("apiFetch — response bodies", () => {
  it("reads a json()-only response double", async () => {
    stubFetch(responseLike(200, { json: async () => ({ id: 1 }) }));
    await expect(apiFetch({ url: "/x", method: "GET" })).resolves.toEqual({ id: 1 });
  });

  it("reads an unparseable json()-only body as undefined", async () => {
    stubFetch(
      responseLike(200, {
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      }),
    );
    await expect(apiFetch({ url: "/x", method: "GET" })).resolves.toBeUndefined();
  });

  it("returns undefined for 205 Reset Content", async () => {
    stubFetch(new Response(null, { status: 205 }));
    await expect(apiFetch({ url: "/x", method: "POST" })).resolves.toBeUndefined();
  });

  it.each([
    ["a blank message", { message: "   " }],
    ["a numeric message", { message: 42 }],
    ["a JSON null body", null],
    ["a body without message", { error: "Bad Request" }],
  ])("falls back to the status text for %s", async (_label, body) => {
    stubFetch(json(body, { status: 400 }));
    const error = (await apiFetch({ url: "/x", method: "POST" }).catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(error).toMatchObject({
      kind: "http",
      status: 400,
      message: "Request failed with status 400",
      messages: ["Request failed with status 400"],
    });
  });

  it("keeps only the non-blank string entries of a message array", async () => {
    stubFetch(json({ message: ["", 5, "name is required", "  "] }, { status: 422 }));
    await expect(apiFetch({ url: "/x", method: "POST" })).rejects.toMatchObject({
      message: "name is required",
      messages: ["name is required"],
    });
  });
});
