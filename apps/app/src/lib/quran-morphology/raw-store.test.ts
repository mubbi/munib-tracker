import {
  mockDeletePath,
  mockDownloadToUri,
  mockEnsureDirectory,
  mockNativeFileStore,
  mockNativeFiles,
  resetNativeFileStoreMock,
} from "@/test-support/mocks/native-file-store";
import { setPlatform } from "@/test-support/platform";
import { installWebCache, type WebCacheFake } from "@/test-support/web-cache";

import {
  type CancelSignal,
  type DownloadProgress,
  deleteStoredMorphology,
  downloadMorphologyFrom,
  readStoredMorphology,
  storedMorphologyBytes,
  WEB_MORPHOLOGY_CACHE,
} from "./raw-store";
import { MorphologyError, QAC_MORPHOLOGY } from "./source";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);

const mockFileText = jest.fn<Promise<string>, [string]>();
jest.mock("expo-file-system", () => ({
  File: jest.fn().mockImplementation((uri: string) => ({ text: () => mockFileText(uri) })),
}));

const FILE_URI = `file:///doc/munib-quran-morphology/${QAC_MORPHOLOGY.fileName}`;
const DIR_URI = "file:///doc/munib-quran-morphology/";
const WEB_KEY = `https://munib.local/quran-morphology/${QAC_MORPHOLOGY.fileName}`;
const URL_A = "https://example.test/qac.txt";

const g = globalThis as Record<string, unknown>;

function newSignal(): CancelSignal {
  return { cancelled: false };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof MorphologyError) return error.code;
    throw error;
  }
  throw new Error("expected a MorphologyError");
}

/** A response whose body streams the given chunks (or fails on `read`). */
function streamResponse(
  chunks: (string | Error)[],
  { headers = {}, onRead }: { headers?: Record<string, string>; onRead?: (i: number) => void } = {},
) {
  let i = 0;
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => chunks.join(""),
    body: {
      getReader: () => ({
        read: async () => {
          onRead?.(i);
          if (i >= chunks.length) return { done: true, value: undefined };
          const chunk = chunks[i++];
          if (chunk instanceof Error) throw chunk;
          return { done: false, value: encoder.encode(chunk) };
        },
      }),
    },
  };
}

function plainResponse(
  body: string,
  { status = 200, headers = {} }: { status?: number; headers?: Record<string, string> } = {},
) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    text: async () => body,
  };
}

function installFetch(impl: (url: string, init?: RequestInit) => Promise<unknown>): jest.Mock {
  const mock = jest.fn(impl);
  globalThis.fetch = mock as unknown as typeof fetch;
  return mock;
}

let restorePlatform: () => void = () => {};

beforeEach(() => {
  resetNativeFileStoreMock();
  mockFileText.mockReset().mockResolvedValue("stored text");
});

afterEach(() => {
  restorePlatform();
  restorePlatform = () => {};
});

describe("native", () => {
  beforeEach(() => {
    restorePlatform = setPlatform({ OS: "ios" });
  });

  describe("readStoredMorphology", () => {
    it("returns null without a documents directory", async () => {
      mockNativeFileStore.documentDir = null;
      await expect(readStoredMorphology()).resolves.toBeNull();
    });

    it("returns null when the file is not on the device", async () => {
      await expect(readStoredMorphology()).resolves.toBeNull();
      expect(mockFileText).not.toHaveBeenCalled();
    });

    it("reads the stored file", async () => {
      mockNativeFiles.set(FILE_URI, { size: 10 });
      await expect(readStoredMorphology()).resolves.toBe("stored text");
      expect(mockFileText).toHaveBeenCalledWith(FILE_URI);
    });

    it("returns null when reading fails", async () => {
      mockNativeFiles.set(FILE_URI, { size: 10 });
      mockFileText.mockRejectedValue(new Error("io"));
      await expect(readStoredMorphology()).resolves.toBeNull();
    });
  });

  describe("storedMorphologyBytes", () => {
    it("is 0 without a documents directory", async () => {
      mockNativeFileStore.documentDir = null;
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });

    it("is 0 when the file is absent", async () => {
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });

    it("is the file size when present", async () => {
      mockNativeFiles.set(FILE_URI, { size: 1234 });
      await expect(storedMorphologyBytes()).resolves.toBe(1234);
    });

    it("is 0 when the file has no known size", async () => {
      mockNativeFiles.set(FILE_URI, { size: undefined as unknown as number });
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });
  });

  describe("deleteStoredMorphology", () => {
    it("deletes the morphology directory", async () => {
      mockNativeFiles.set(FILE_URI, { size: 1 });
      await deleteStoredMorphology();
      expect(mockDeletePath).toHaveBeenCalledWith(DIR_URI);
      expect(mockNativeFiles.has(FILE_URI)).toBe(false);
    });

    it("does nothing without a documents directory", async () => {
      mockNativeFileStore.documentDir = null;
      await deleteStoredMorphology();
      expect(mockDeletePath).not.toHaveBeenCalled();
    });

    it("swallows delete failures", async () => {
      mockDeletePath.mockImplementationOnce(() => {
        throw new Error("busy");
      });
      await expect(deleteStoredMorphology()).resolves.toBeUndefined();
    });
  });

  describe("downloadMorphologyFrom", () => {
    it("downloads into the documents directory and returns the stored text", async () => {
      mockDownloadToUri.mockImplementation(async (_remote: string, local: string) => {
        mockNativeFiles.set(local, { size: 500 });
        return { uri: local, status: 200 };
      });
      const progress: DownloadProgress[] = [];
      const text = await downloadMorphologyFrom(URL_A, (p) => progress.push(p), newSignal());
      expect(text).toBe("stored text");
      expect(mockEnsureDirectory).toHaveBeenCalledWith(DIR_URI);
      expect(mockDownloadToUri).toHaveBeenCalledWith(URL_A, FILE_URI, undefined);
      expect(progress).toEqual([
        { bytesDone: 0, bytesTotal: QAC_MORPHOLOGY.bytes },
        { bytesDone: 500, bytesTotal: 500 },
      ]);
    });

    it("falls back to the pinned size when the file size is unknown", async () => {
      mockDownloadToUri.mockImplementation(async (_remote: string, local: string) => {
        mockNativeFiles.set(local, { size: undefined as unknown as number });
        return { uri: local, status: 200 };
      });
      const progress: DownloadProgress[] = [];
      await downloadMorphologyFrom(URL_A, (p) => progress.push(p), newSignal());
      expect(progress.at(-1)).toEqual({
        bytesDone: QAC_MORPHOLOGY.bytes,
        bytesTotal: QAC_MORPHOLOGY.bytes,
      });
    });

    it("fails with storage-failed without a documents directory", async () => {
      mockNativeFileStore.documentDir = null;
      await expect(codeOf(downloadMorphologyFrom(URL_A, jest.fn(), newSignal()))).resolves.toBe(
        "storage-failed",
      );
    });

    it("fails with storage-failed when the directory cannot be created", async () => {
      mockEnsureDirectory.mockImplementationOnce(() => {
        throw new Error("read-only");
      });
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error).toBeInstanceOf(MorphologyError);
      expect(error.code).toBe("storage-failed");
      expect(error.message).toBe("storage-failed: read-only");
    });

    it("reports no-connection when the download throws", async () => {
      mockDownloadToUri.mockRejectedValue(new Error("offline"));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("no-connection");
      expect(error.message).toBe("no-connection: offline");
    });

    it("reports no-connection without detail when the download rejects with nothing", async () => {
      mockDownloadToUri.mockRejectedValue(undefined);
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.message).toBe("no-connection");
    });

    it("reports cancellation when the download throws after cancel", async () => {
      const signal = newSignal();
      mockDownloadToUri.mockImplementation(async () => {
        signal.cancelled = true;
        throw new Error("aborted");
      });
      await expect(codeOf(downloadMorphologyFrom(URL_A, jest.fn(), signal))).resolves.toBe(
        "download-cancelled",
      );
    });

    it("deletes the partial file when cancelled during the download", async () => {
      const signal = newSignal();
      mockDownloadToUri.mockImplementation(async (_remote: string, local: string) => {
        mockNativeFiles.set(local, { size: 3 });
        signal.cancelled = true;
        return { uri: local, status: 200 };
      });
      await expect(codeOf(downloadMorphologyFrom(URL_A, jest.fn(), signal))).resolves.toBe(
        "download-cancelled",
      );
      expect(mockDeletePath).toHaveBeenCalledWith(FILE_URI);
      expect(mockNativeFiles.has(FILE_URI)).toBe(false);
    });

    it.each([404, 199])("deletes the file and fails on HTTP %i", async (status) => {
      mockDownloadToUri.mockImplementation(async (_remote: string, local: string) => {
        mockNativeFiles.set(local, { size: 3 });
        return { uri: local, status };
      });
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("download-failed");
      expect(error.message).toBe(`download-failed: HTTP ${status}`);
      expect(mockDeletePath).toHaveBeenCalledWith(FILE_URI);
    });

    it("fails with storage-failed when the downloaded file cannot be read", async () => {
      mockFileText.mockRejectedValue(new Error("corrupt"));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("storage-failed");
      expect(error.message).toBe("storage-failed: corrupt");
    });
  });
});

describe("web", () => {
  let web: WebCacheFake;
  let previousAbortController: unknown;

  beforeEach(() => {
    restorePlatform = setPlatform({ OS: "web" });
    web = installWebCache();
    previousAbortController = g.AbortController;
  });

  afterEach(() => {
    web.restore();
    g.AbortController = previousAbortController;
  });

  function withoutCacheStorage(): void {
    delete g.caches;
  }

  describe("readStoredMorphology", () => {
    it("returns null without Cache Storage", async () => {
      withoutCacheStorage();
      await expect(readStoredMorphology()).resolves.toBeNull();
    });

    it("returns null when the bucket has no entry", async () => {
      await expect(readStoredMorphology()).resolves.toBeNull();
      expect(web.caches.open).toHaveBeenCalledWith(WEB_MORPHOLOGY_CACHE);
    });

    it("returns the cached text", async () => {
      web.cache.match.mockResolvedValueOnce(plainResponse("cached"));
      await expect(readStoredMorphology()).resolves.toBe("cached");
      expect(web.cache.match).toHaveBeenCalledWith(WEB_KEY);
    });

    it("returns null when Cache Storage throws", async () => {
      web.caches.open.mockRejectedValueOnce(new Error("denied"));
      await expect(readStoredMorphology()).resolves.toBeNull();
    });
  });

  describe("storedMorphologyBytes", () => {
    it("is 0 without Cache Storage", async () => {
      withoutCacheStorage();
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });

    it("is 0 when nothing is cached", async () => {
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });

    it("uses the stored content-length", async () => {
      web.cache.match.mockResolvedValueOnce(
        plainResponse("x", { headers: { "content-length": "4321" } }),
      );
      await expect(storedMorphologyBytes()).resolves.toBe(4321);
    });

    it.each([
      ["missing", {}],
      ["non-numeric", { "content-length": "abc" }],
      ["zero", { "content-length": "0" }],
    ])("falls back to the pinned size when content-length is %s", async (_label, headers) => {
      web.cache.match.mockResolvedValueOnce(plainResponse("x", { headers }));
      await expect(storedMorphologyBytes()).resolves.toBe(QAC_MORPHOLOGY.bytes);
    });

    it("is 0 when Cache Storage throws", async () => {
      web.caches.open.mockRejectedValueOnce(new Error("denied"));
      await expect(storedMorphologyBytes()).resolves.toBe(0);
    });
  });

  describe("deleteStoredMorphology", () => {
    it("drops the whole bucket", async () => {
      await deleteStoredMorphology();
      expect(web.caches.delete).toHaveBeenCalledWith(WEB_MORPHOLOGY_CACHE);
      expect(mockDeletePath).not.toHaveBeenCalled();
    });

    it("does nothing without Cache Storage", async () => {
      const del = web.caches.delete;
      withoutCacheStorage();
      await deleteStoredMorphology();
      expect(del).not.toHaveBeenCalled();
      expect(mockDeletePath).not.toHaveBeenCalled();
    });

    it("swallows bucket delete failures", async () => {
      web.caches.delete.mockRejectedValueOnce(new Error("denied"));
      await expect(deleteStoredMorphology()).resolves.toBeUndefined();
    });
  });

  describe("downloadMorphologyFrom", () => {
    it("streams the body, reports progress and caches it", async () => {
      const fetchMock = installFetch(async () =>
        streamResponse(["ab", "cd"], { headers: { "content-length": "3" } }),
      );
      const progress: DownloadProgress[] = [];
      const text = await downloadMorphologyFrom(URL_A, (p) => progress.push(p), newSignal());
      expect(text).toBe("abcd");
      expect(fetchMock).toHaveBeenCalledWith(
        URL_A,
        expect.objectContaining({ cache: "no-store", signal: expect.anything() }),
      );
      // bytesTotal never drops below what already arrived.
      expect(progress).toEqual([
        { bytesDone: 2, bytesTotal: 3 },
        { bytesDone: 4, bytesTotal: 4 },
      ]);
      expect(web.cache.put).toHaveBeenCalledWith(WEB_KEY, expect.anything());
      const stored = web.cache.put.mock.calls[0][1] as Response;
      expect(stored.headers.get("content-length")).toBe("4");
      await expect(stored.text()).resolves.toBe("abcd");
    });

    it("reads the whole text when the body is not streamable", async () => {
      installFetch(async () => plainResponse("whole"));
      const progress: DownloadProgress[] = [];
      const text = await downloadMorphologyFrom(URL_A, (p) => progress.push(p), newSignal());
      expect(text).toBe("whole");
      expect(progress).toEqual([
        { bytesDone: QAC_MORPHOLOGY.bytes, bytesTotal: QAC_MORPHOLOGY.bytes },
      ]);
    });

    it("reads the whole text when the body has no reader", async () => {
      installFetch(async () => ({
        ...plainResponse("whole", { headers: { "content-length": "5" } }),
        body: {},
      }));
      const progress: DownloadProgress[] = [];
      await expect(
        downloadMorphologyFrom(URL_A, (p) => progress.push(p), newSignal()),
      ).resolves.toBe("whole");
      expect(progress).toEqual([{ bytesDone: 5, bytesTotal: 5 }]);
    });

    it("aborts the request when the signal's cancel hook runs", async () => {
      let seenSignal: AbortSignal | undefined;
      const signal = newSignal();
      installFetch(async (_url, init) => {
        seenSignal = init?.signal ?? undefined;
        signal.onCancel?.();
        return plainResponse("x");
      });
      await downloadMorphologyFrom(URL_A, jest.fn(), signal);
      expect(seenSignal?.aborted).toBe(true);
    });

    it("works without AbortController", async () => {
      g.AbortController = undefined;
      const signal = newSignal();
      const fetchMock = installFetch(async () => {
        signal.onCancel?.();
        return plainResponse("x");
      });
      await expect(downloadMorphologyFrom(URL_A, jest.fn(), signal)).resolves.toBe("x");
      expect(fetchMock.mock.calls[0][1]).toEqual({ signal: undefined, cache: "no-store" });
    });

    it("reports no-connection when fetch rejects", async () => {
      installFetch(async () => {
        throw new Error("offline");
      });
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("no-connection");
      expect(error.message).toBe("no-connection: offline");
    });

    it("reports no-connection without detail when fetch rejects with nothing", async () => {
      installFetch(() => Promise.reject(undefined));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.message).toBe("no-connection");
    });

    it("reports cancellation when fetch rejects after cancel", async () => {
      const signal = newSignal();
      installFetch(async () => {
        signal.cancelled = true;
        throw new Error("aborted");
      });
      await expect(codeOf(downloadMorphologyFrom(URL_A, jest.fn(), signal))).resolves.toBe(
        "download-cancelled",
      );
    });

    it("fails with download-failed on a non-OK response", async () => {
      installFetch(async () => plainResponse("", { status: 503 }));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("download-failed");
      expect(error.message).toBe("download-failed: HTTP 503");
    });

    it("stops streaming when cancelled mid-download", async () => {
      const signal = newSignal();
      installFetch(async () =>
        streamResponse(["ab", "cd"], {
          onRead: (i) => {
            if (i === 1) signal.cancelled = true;
          },
        }),
      );
      const onProgress = jest.fn();
      await expect(codeOf(downloadMorphologyFrom(URL_A, onProgress, signal))).resolves.toBe(
        "download-cancelled",
      );
      expect(onProgress).toHaveBeenCalledTimes(1);
      expect(web.cache.put).not.toHaveBeenCalled();
    });

    it("reports cancellation when a read fails after cancel", async () => {
      const signal = newSignal();
      installFetch(async () =>
        streamResponse([new Error("aborted")], {
          onRead: () => {
            signal.cancelled = true;
          },
        }),
      );
      await expect(codeOf(downloadMorphologyFrom(URL_A, jest.fn(), signal))).resolves.toBe(
        "download-cancelled",
      );
    });

    it("reports no-connection when a read fails", async () => {
      installFetch(async () => streamResponse(["ab", new Error("reset")]));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.code).toBe("no-connection");
      expect(error.message).toBe("no-connection: reset");
    });

    it("reports no-connection without detail when a read rejects with nothing", async () => {
      installFetch(async () => ({
        ...plainResponse(""),
        body: { getReader: () => ({ read: () => Promise.reject(null) }) },
      }));
      const error = await downloadMorphologyFrom(URL_A, jest.fn(), newSignal()).catch((e) => e);
      expect(error.message).toBe("no-connection");
    });

    it("reports cancellation when cancelled after the body arrived", async () => {
      const signal = newSignal();
      installFetch(async () => plainResponse("whole"));
      await expect(
        codeOf(
          downloadMorphologyFrom(
            URL_A,
            () => {
              signal.cancelled = true;
            },
            signal,
          ),
        ),
      ).resolves.toBe("download-cancelled");
      expect(web.cache.put).not.toHaveBeenCalled();
    });

    it("returns the text without caching when Cache Storage is missing", async () => {
      const put = web.cache.put;
      withoutCacheStorage();
      installFetch(async () => plainResponse("whole"));
      await expect(downloadMorphologyFrom(URL_A, jest.fn(), newSignal())).resolves.toBe("whole");
      expect(put).not.toHaveBeenCalled();
    });

    it("keeps the text when caching fails", async () => {
      web.cache.put.mockRejectedValueOnce(new Error("quota"));
      installFetch(async () => plainResponse("whole"));
      await expect(downloadMorphologyFrom(URL_A, jest.fn(), newSignal())).resolves.toBe("whole");
      expect(web.cache.put).toHaveBeenCalledTimes(1);
    });
  });
});
