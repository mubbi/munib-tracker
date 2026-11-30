import * as ossReport from "@/lib/report-oss-content-download-failure";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import { setPlatform } from "@/test-support/platform";

import { clearStaticJsonCache, fetchStaticJson, utf8ByteLength } from "./static-json-fetch";

/**
 * MOB-SEC-7 / MOB-Q-6 edges of the CDN JSON fetch: a caller abort before the
 * first request, failure reporting per error class, the content-problem
 * short-circuit (no mirror retry for bytes the mirror would serve identically),
 * and runtimes without `AbortController` / `TextEncoder`.
 */

const URL_GH = "https://cdn.jsdelivr.net/gh/owner/repo@1/editions/x.json";
const MIRROR = "https://raw.githubusercontent.com/owner/repo/1/editions/x.json";
const CONTEXT = {
  contentKind: "quran_edition" as const,
  contentKey: "quran_edition:x:1",
  sourceProvider: "owner/repo",
};

let report: jest.SpyInstance;

beforeEach(() => {
  clearStaticJsonCache();
  report = jest.spyOn(ossReport, "reportOssContentDownloadFailure").mockImplementation(() => {});
});

afterEach(() => {
  report.mockRestore();
});

describe("caller abort", () => {
  it("never requests anything when the signal is already aborted", async () => {
    const fetchMock = mockFetch(fakeResponse({ ok: 1 }));
    const controller = new AbortController();
    const reason = new Error("screen closed");
    controller.abort(reason);

    await expect(fetchStaticJson(URL_GH, CONTEXT, { signal: controller.signal })).rejects.toBe(
      reason,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("does not cache anything for an aborted request", async () => {
    const controller = new AbortController();
    controller.abort();
    mockFetch(fakeResponse({ ok: 1 }));
    await expect(
      fetchStaticJson(URL_GH, undefined, { signal: controller.signal }),
    ).rejects.toBeDefined();

    const fetchMock = mockFetch(fakeResponse({ fresh: true }));
    await expect(fetchStaticJson(URL_GH)).resolves.toEqual({ fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("still refuses when an aborted signal carries no reason", async () => {
    const fetchMock = mockFetch(fakeResponse({ ok: 1 }));
    const signal = {
      aborted: true,
      reason: undefined,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;

    await expect(fetchStaticJson(URL_GH, CONTEXT, { signal })).rejects.toThrow(
      `Aborted: ${URL_GH}`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });
});

describe("failure reporting", () => {
  /** A 2xx response whose body stream fails with `error`. */
  const brokenBody = (error: Error) => ({
    ...fakeResponse({}),
    text: () => Promise.reject(error),
  });

  it("reports an unreadable 2xx body (SyntaxError) as a parse error without the mirror", async () => {
    const fetchMock = mockFetch(brokenBody(new SyntaxError("bad stream")));

    await expect(fetchStaticJson(URL_GH, CONTEXT)).rejects.toThrow("bad stream");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "parse_error" }));
  });

  it("retries the mirror after a body that broke off, then reports it as a download failure", async () => {
    const fetchMock = mockFetch(brokenBody(new Error("stream reset")));

    await expect(fetchStaticJson(URL_GH, CONTEXT)).rejects.toThrow("stream reset");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "download_failed" }));
  });

  it("reports the primary HTTP status after every mirror failed", async () => {
    const fetchMock = mockFetch(
      fakeResponse("forbidden", { status: 403 }),
      fakeResponse("missing", { status: 404 }),
    );

    await expect(fetchStaticJson(URL_GH, CONTEXT)).rejects.toThrow(`HTTP 403 for ${URL_GH}`);

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([URL_GH, MIRROR]);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        ...CONTEXT,
        sourceUrl: URL_GH,
        errorCode: "http_error",
        httpStatus: 403,
      }),
    );
  });

  it("does not report without a context", async () => {
    mockFetch(fakeResponse("gone", { status: 410 }));
    await expect(fetchStaticJson(URL_GH)).rejects.toThrow("HTTP 410");
    expect(report).not.toHaveBeenCalled();
  });

  it("reports a 2xx body that is not JSON as a parse error and skips the mirror", async () => {
    const fetchMock = mockFetch(fakeResponse("<html>captive portal</html>"));

    await expect(fetchStaticJson(URL_GH, CONTEXT)).rejects.toBeInstanceOf(SyntaxError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "parse_error" }));
  });

  it("reports a wrong shape as a parse error and never caches it", async () => {
    const fetchMock = mockFetch(fakeResponse({ rows: "tampered" }));
    const validate = (data: unknown) => Array.isArray((data as { rows?: unknown }).rows);

    await expect(fetchStaticJson(URL_GH, CONTEXT, { validate })).rejects.toThrow(
      "Unexpected JSON shape",
    );
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "parse_error" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    mockFetch(fakeResponse({ rows: [1] }));
    await expect(fetchStaticJson(URL_GH, CONTEXT, { validate })).resolves.toEqual({ rows: [1] });
  });

  it("caches only the payload that passed validation, under the requested URL", async () => {
    const fetchMock = mockFetch(fakeResponse({ rows: "bad" }), fakeResponse({ rows: [2] }));
    const validate = (data: unknown) => Array.isArray((data as { rows?: unknown }).rows);

    await expect(fetchStaticJson(URL_GH, undefined, { validate })).resolves.toEqual({ rows: [2] });
    await expect(fetchStaticJson(URL_GH, undefined, { validate })).resolves.toEqual({ rows: [2] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never retries an over-cap body on the mirror", async () => {
    const fetchMock = mockFetch(fakeResponse({ pad: "x".repeat(200) }));

    await expect(fetchStaticJson(URL_GH, CONTEXT, { maxBytes: 64 })).rejects.toThrow(
      "Response too large",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "download_failed" }));
  });
});

describe("request options", () => {
  it("asks the browser HTTP cache to reuse responses on web", async () => {
    const restore = setPlatform({ OS: "web" });
    try {
      const fetchMock = mockFetch(fakeResponse({ ok: 1 }));
      await fetchStaticJson(URL_GH);
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: "force-cache" });
    } finally {
      restore();
    }
  });

  it("leaves the cache mode to the platform on native", async () => {
    const fetchMock = mockFetch(fakeResponse({ ok: 1 }));
    await fetchStaticJson(URL_GH);
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty("cache");
    expect((fetchMock.mock.calls[0]?.[1] ?? {}) as RequestInit).toHaveProperty("signal");
    expect(((fetchMock.mock.calls[0]?.[1] ?? {}) as RequestInit).signal).toBeInstanceOf(
      AbortSignal,
    );
  });
});

describe("runtimes without AbortController / TextEncoder", () => {
  function withoutGlobal<T>(key: "AbortController" | "TextEncoder", run: () => Promise<T>) {
    const original = globalThis[key];
    (globalThis as Record<string, unknown>)[key] = undefined;
    return run().finally(() => {
      (globalThis as Record<string, unknown>)[key] = original;
    });
  }

  it("still fetches (without a signal) when AbortController is missing", async () => {
    const fetchMock = mockFetch(fakeResponse({ ok: 1 }));

    await expect(withoutGlobal("AbortController", () => fetchStaticJson(URL_GH))).resolves.toEqual({
      ok: 1,
    });
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty("signal");
  });

  it("still applies the cap when TextEncoder is missing", async () => {
    // ASCII: 22 bytes, close enough to the cap that the cheap bound can't decide.
    mockFetch(fakeResponse(JSON.stringify("a".repeat(20))));
    await expect(
      withoutGlobal("TextEncoder", () => fetchStaticJson(URL_GH, undefined, { maxBytes: 30 })),
    ).resolves.toBe("a".repeat(20));

    clearStaticJsonCache();
    mockFetch(fakeResponse(JSON.stringify("ب".repeat(40))));
    await expect(
      withoutGlobal("TextEncoder", () => fetchStaticJson(URL_GH, undefined, { maxBytes: 30 })),
    ).rejects.toThrow("Response too large (42 bytes, cap 30)");
  });

  it("utf8ByteLength matches TextEncoder for every width and lone surrogates", () => {
    const samples = [
      "",
      "abc",
      "ب",
      "€",
      "😀",
      "a😀b",
      "\ud800",
      "x\udc00y",
      "\ud83d",
      "aب€😀\ud800",
    ];
    for (const sample of samples) {
      expect(utf8ByteLength(sample)).toBe(new TextEncoder().encode(sample).byteLength);
    }
  });

  // Bodies whose UTF-16 length is under the cap but whose UTF-8 size is over it:
  // the cap is on bytes, with or without TextEncoder.
  describe.each([
    ["with TextEncoder", <T>(run: () => Promise<T>) => run()],
    ["without TextEncoder", <T>(run: () => Promise<T>) => withoutGlobal("TextEncoder", run)],
  ])("multi-byte bodies %s", (_label, runIn) => {
    it.each([
      // [label, body text, exact UTF-8 bytes]
      ["2-byte Arabic", JSON.stringify("ب".repeat(20)), 42],
      ["3-byte euro signs", JSON.stringify("€".repeat(20)), 62],
      ["4-byte emoji (surrogate pairs)", JSON.stringify("😀".repeat(10)), 42],
      ["mixed widths", JSON.stringify("aب€😀".repeat(5)), 52],
    ])("refuses %s one byte over the cap and accepts it at the cap", async (_l, body, bytes) => {
      clearStaticJsonCache();
      mockFetch(fakeResponse(body));
      await expect(
        runIn(() => fetchStaticJson(URL_GH, undefined, { maxBytes: bytes - 1 })),
      ).rejects.toThrow(`Response too large (${bytes} bytes, cap ${bytes - 1})`);

      clearStaticJsonCache();
      mockFetch(fakeResponse(body));
      await expect(
        runIn(() => fetchStaticJson(URL_GH, undefined, { maxBytes: bytes })),
      ).resolves.toBe(JSON.parse(body));
    });

    it("counts a lone surrogate as the 3-byte replacement character TextEncoder emits", async () => {
      // `"` + 10 × lone high surrogate + `"`: 10 × 3 + 2 = 32 bytes (U+FFFD each).
      const body = `"${"\ud800".repeat(10)}"`;
      clearStaticJsonCache();
      mockFetch(fakeResponse(body));
      await expect(
        runIn(() => fetchStaticJson(URL_GH, undefined, { maxBytes: 31 })),
      ).rejects.toThrow("Response too large (32 bytes, cap 31)");
    });
  });
});
