import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

import * as ossReport from "@/lib/report-oss-content-download-failure";
import { deferred } from "@/test-support/async";
import { fakeResponse } from "@/test-support/fetch";

import {
  clearStaticJsonCache,
  fetchStaticJson,
  STATIC_JSON_MAX_BYTES,
  STATIC_JSON_TIMEOUT_MS,
  staticJsonMirrorUrls,
} from "./static-json-fetch";

const asResponse = (reply: ReturnType<typeof fakeResponse>) => reply as unknown as Response;

describe("fetchStaticJson", () => {
  beforeEach(() => {
    clearStaticJsonCache();
    jest.restoreAllMocks();
    // jest.setup installs `fetch` as a shared jest.fn — spyOn reuses it, so
    // reset its call history between tests.
    jest.clearAllMocks();
  });

  it("returns cached data without a second network call for the same URL", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(asResponse(fakeResponse({ chapter: [{ verse: 1, text: "Bismillah" }] })));

    const url = "https://cdn.example.com/editions/eng-test/1.json";
    const first = await fetchStaticJson<{ chapter: Array<{ verse: number; text: string }> }>(url);
    const second = await fetchStaticJson(url);

    expect(first.chapter[0]?.text).toBe("Bismillah");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps jsDelivr GitHub URLs to the GitHub raw mirror", () => {
    expect(
      staticJsonMirrorUrls(
        "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari.min.json",
      ),
    ).toEqual([
      "https://raw.githubusercontent.com/fawazahmed0/hadith-api/1/editions/eng-bukhari.min.json",
    ]);
    expect(
      staticJsonMirrorUrls(
        "https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir/en-tafisr-ibn-kathir/56.json",
      ),
    ).toEqual([
      "https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir/en-tafisr-ibn-kathir/56.json",
    ]);
    expect(staticJsonMirrorUrls("https://cdn.example.com/x.json")).toEqual([]);
  });

  it("falls back to GitHub raw when jsDelivr refuses the file (403 package size)", async () => {
    const url =
      "https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions/eng-mustafakhattaba/1.json";
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(asResponse(fakeResponse({}, { status: 403 })))
      .mockResolvedValueOnce(
        asResponse(fakeResponse({ chapter: [{ verse: 1, text: "In the Name of Allah" }] })),
      );

    const data = await fetchStaticJson<{ chapter: Array<{ text: string }> }>(url);
    expect(data.chapter[0]?.text).toBe("In the Name of Allah");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      "https://raw.githubusercontent.com/fawazahmed0/quran-api/1/editions/eng-mustafakhattaba/1.json",
    );

    // Cached under the primary URL — no further network.
    await fetchStaticJson(url);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws the primary HTTP error when every mirror fails", async () => {
    const url =
      "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-bukhari.min.json";
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(asResponse(fakeResponse({}, { status: 404 })))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(fetchStaticJson(url)).rejects.toThrow(`HTTP 404 for ${url}`);
  });
});

describe("fetchStaticJson — shared downloads", () => {
  const url = "https://cdn.example.com/editions/eng-shared/1.json";
  const body = { chapter: [{ verse: 1, text: "Bismillah" }] };

  beforeEach(() => {
    clearStaticJsonCache();
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it("joins a download already in progress instead of starting another", async () => {
    const reply = deferred<Response>();
    const fetchMock = jest.spyOn(globalThis, "fetch").mockReturnValue(reply.promise);

    const first = fetchStaticJson(url);
    const second = fetchStaticJson(url);
    reply.resolve(asResponse(fakeResponse(body)));

    await expect(Promise.all([first, second])).resolves.toEqual([body, body]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("starts a fresh download once a shared one has failed", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(asResponse(fakeResponse({}, { status: 500 })))
      .mockResolvedValueOnce(asResponse(fakeResponse(body)));

    await expect(fetchStaticJson(url)).rejects.toThrow("HTTP 500");
    await expect(fetchStaticJson(url)).resolves.toEqual(body);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives a cancellable call its own request", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => asResponse(fakeResponse(body)));

    await Promise.all([
      fetchStaticJson(url),
      fetchStaticJson(url, undefined, { signal: new AbortController().signal }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps nothing in memory when memoryCache is off", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => asResponse(fakeResponse(body)));

    await fetchStaticJson(url, undefined, { memoryCache: false });
    await fetchStaticJson(url, undefined, { memoryCache: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("fetchStaticJson — size cap (MOB-SEC-7)", () => {
  const url = "https://cdn.jsdelivr.net/gh/owner/repo@1/big.json";
  let report: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    clearStaticJsonCache();
    jest.clearAllMocks();
    report = jest.spyOn(ossReport, "reportOssContentDownloadFailure").mockImplementation(() => {});
  });

  it("defaults to a 32 MiB cap", () => {
    expect(STATIC_JSON_MAX_BYTES).toBe(32 * 1024 * 1024);
  });

  it("refuses a declared Content-Length over the cap without reading the body", async () => {
    const reply = fakeResponse({ ok: 1 }, { headers: { "Content-Length": "2048" } });
    const text = jest.spyOn(reply, "text");
    const fetchMock = jest.spyOn(globalThis, "fetch").mockResolvedValue(asResponse(reply));

    await expect(fetchStaticJson(url, undefined, { maxBytes: 1024 })).rejects.toThrow(
      "Response too large (2048 bytes, cap 1024)",
    );
    expect(text).not.toHaveBeenCalled();
    // The mirror serves the same bytes: no second download.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("measures the body in UTF-8 bytes when no length is declared", async () => {
    // 400 Arabic letters = 800 UTF-8 bytes but only 400 UTF-16 code units.
    const body = { text: "ب".repeat(400) };
    jest.spyOn(globalThis, "fetch").mockResolvedValue(asResponse(fakeResponse(body)));

    await expect(fetchStaticJson(url, undefined, { maxBytes: 700 })).rejects.toThrow(
      "Response too large",
    );
    clearStaticJsonCache();
    await expect(fetchStaticJson(url, undefined, { maxBytes: 900 })).resolves.toEqual(body);
  });

  it("reports an over-cap body as download_failed and never caches it", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(asResponse(fakeResponse({ pad: "x".repeat(64) })));
    const context = {
      contentKind: "quran_edition" as const,
      contentKey: "quran_edition:x:1",
      sourceProvider: "owner/repo",
    };

    await expect(fetchStaticJson(url, context, { maxBytes: 16 })).rejects.toThrow("too large");
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "download_failed" }));

    await expect(fetchStaticJson(url, context, { maxBytes: 16 })).rejects.toThrow("too large");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("fetchStaticJson — structural check", () => {
  const url = "https://cdn.jsdelivr.net/gh/owner/repo@1/shape.json";
  const isRows = (data: unknown) => Array.isArray((data as { rows?: unknown }).rows);

  beforeEach(() => {
    clearStaticJsonCache();
    jest.clearAllMocks();
  });

  it("tries the mirror when the primary serves the wrong shape", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(asResponse(fakeResponse({ rows: "tampered" })))
      .mockResolvedValueOnce(asResponse(fakeResponse({ rows: [1] })));

    await expect(fetchStaticJson(url, undefined, { validate: isRows })).resolves.toEqual({
      rows: [1],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects (and never caches) a shape every mirror gets wrong", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(asResponse(fakeResponse({ rows: "tampered" })));

    await expect(fetchStaticJson(url, undefined, { validate: isRows })).rejects.toThrow(
      `Unexpected JSON shape for ${url}`,
    );
    await expect(fetchStaticJson(url, undefined, { validate: isRows })).rejects.toThrow(
      "Unexpected JSON shape",
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("fetchStaticJson — retryPrimary / isEmpty", () => {
  const url = "https://cdn.jsdelivr.net/gh/owner/repo@main/rows.json";
  const options = { retryPrimary: true, isEmpty: (d: unknown) => (d as unknown[]).length === 0 };
  const context = {
    contentKind: "quran_edition" as const,
    contentKey: "k",
    sourceProvider: "owner/repo",
  };

  beforeEach(() => {
    clearStaticJsonCache();
    jest.clearAllMocks();
  });

  it("retries the primary past the HTTP cache before the mirror", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(asResponse(fakeResponse([])))
      .mockResolvedValueOnce(asResponse(fakeResponse({}, { status: 503 })))
      .mockResolvedValueOnce(asResponse(fakeResponse([1])));

    await expect(fetchStaticJson(url, undefined, options)).resolves.toEqual([1]);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      url,
      url,
      "https://raw.githubusercontent.com/owner/repo/main/rows.json",
    ]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "reload" });
  });

  it("reports empty_payload even when another host was unreachable", async () => {
    const report = jest
      .spyOn(ossReport, "reportOssContentDownloadFailure")
      .mockImplementation(() => {});
    jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(asResponse(fakeResponse([])));

    await expect(fetchStaticJson(url, context, options)).rejects.toThrow("Empty payload");
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "empty_payload" }));
  });

  it("goes straight to the mirror after a timeout", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValueOnce(asResponse(fakeResponse([1])));

    await expect(fetchStaticJson(url, undefined, { ...options, timeoutMs: 20 })).resolves.toEqual([
      1,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("fetchStaticJson — timeouts (MOB-Q-6)", () => {
  const url = "https://cdn.jsdelivr.net/gh/owner/repo@1/slow.json";
  const mirror = "https://raw.githubusercontent.com/owner/repo/1/slow.json";

  /** A request that never answers, but rejects like `fetch` once its signal aborts. */
  const hang = (_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
      );
    });

  beforeEach(() => {
    clearStaticJsonCache();
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("moves on to the mirror when jsDelivr hangs", async () => {
    let primarySignal: AbortSignal | undefined;
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce((input, init) => {
        primarySignal = init?.signal ?? undefined;
        return hang(input, init);
      })
      .mockResolvedValueOnce(asResponse(fakeResponse({ ok: true })));

    const pending = fetchStaticJson(url);
    await jest.advanceTimersByTimeAsync(STATIC_JSON_TIMEOUT_MS);

    await expect(pending).resolves.toEqual({ ok: true });
    expect(primarySignal?.aborted).toBe(true);
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(mirror);
  });

  it("still moves on when the transport ignores the abort signal", async () => {
    jest
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValueOnce(asResponse(fakeResponse({ ok: 2 })));

    const pending = fetchStaticJson(url, undefined, { timeoutMs: 1_000 });
    await jest.advanceTimersByTimeAsync(1_000);

    await expect(pending).resolves.toEqual({ ok: 2 });
  });

  it("classifies a timeout on every mirror as a connectivity failure", async () => {
    const report = jest
      .spyOn(ossReport, "reportOssContentDownloadFailure")
      .mockImplementation(() => {});
    jest.spyOn(globalThis, "fetch").mockImplementation(hang);

    const pending = fetchStaticJson(
      url,
      { contentKind: "quran_edition", contentKey: "k", sourceProvider: "owner/repo" },
      { timeoutMs: 500 },
    );
    const assertion = expect(pending).rejects.toThrow("Request timed out after 500 ms");
    await jest.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "network_error" }));
  });

  it("stops without trying the mirror or reporting when the caller aborts", async () => {
    const report = jest
      .spyOn(ossReport, "reportOssContentDownloadFailure")
      .mockImplementation(() => {});
    const fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(hang);
    const controller = new AbortController();

    const pending = fetchStaticJson(
      url,
      { contentKind: "quran_edition", contentKey: "k", sourceProvider: "owner/repo" },
      { signal: controller.signal },
    );
    const assertion = expect(pending).rejects.toThrow("Aborted");
    controller.abort();
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });
});
