import {
  deleteStoredPack,
  dropStoredPackFile,
  packFontUri,
  packKey,
  readPackJson,
  readPackText,
  storedPackBytes,
  WEB_INDOPAK_CACHE,
} from "@/lib/indopak/pack-store";
import type { DirectoryEntry } from "@/lib/native-file-store";
import { reportOssContentDownloadFailure } from "@/lib/report-oss-content-download-failure";
import { fakeResponse, mockFetch } from "@/test-support/fetch";
import {
  mockDeletePath,
  mockDownloadToUri,
  mockNativeFileStore,
  mockNativeFiles,
  nativeFileStoreMock,
  resetNativeFileStoreMock,
} from "@/test-support/mocks/native-file-store";
import { usePlatform } from "@/test-support/platform";
import { fakeCacheResponse, installWebCache, type WebCacheFake } from "@/test-support/web-cache";

jest.mock(
  "@/lib/native-file-store",
  () => require("@/test-support/mocks/native-file-store").nativeFileStoreMock,
);
jest.mock("@/lib/report-oss-content-download-failure", () => ({
  ...jest.requireActual("@/lib/report-oss-content-download-failure"),
  reportOssContentDownloadFailure: jest.fn(),
}));

const mockFileText = jest.fn<Promise<string>, [string]>();
jest.mock("expo-file-system", () => ({
  File: jest.fn().mockImplementation((uri: string) => ({ text: () => mockFileText(uri) })),
}));

const report = jest.mocked(reportOssContentDownloadFailure);
/** Each download as `[remote, local]` (the mock also receives optional headers). */
const downloads = () => mockDownloadToUri.mock.calls.map(([remote, local]) => [remote, local]);

const BASE = "https://cdn.jsdelivr.net/gh/example/indopak-pack@v1";
const MIRROR = "https://raw.githubusercontent.com/example/indopak-pack/v1";
const STORED = `file:///doc/munib-indopak/${packKey(BASE)}/text.json`;

beforeEach(() => {
  resetNativeFileStoreMock();
  report.mockClear();
  mockFileText.mockReset().mockResolvedValue('{"version":1}');
});

describe("packKey", () => {
  it("gives each pack URL its own stable folder", () => {
    expect(packKey(BASE)).toBe(packKey(BASE));
    expect(packKey(BASE)).not.toBe(packKey(`${BASE}x`));
    expect(packKey(BASE)).toMatch(/^[0-9a-z]+$/);
  });
});

describe("Indo-Pak pack store (native)", () => {
  usePlatform({ OS: "ios" });

  it("reads a stored file without touching the network", async () => {
    mockNativeFiles.set(STORED, { size: 10 });
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 1 });
    expect(mockDownloadToUri).not.toHaveBeenCalled();
    expect(mockFileText).toHaveBeenCalledWith(STORED);
  });

  it("downloads a missing file beside its final name, then moves it in place", async () => {
    await readPackJson(BASE, "text.json");
    expect(downloads()).toEqual([[`${BASE}/text.json`, `${STORED}.part`]]);
    expect(mockNativeFiles.has(STORED)).toBe(true);
    expect(mockNativeFiles.has(`${STORED}.part`)).toBe(false);
  });

  it("falls back to the GitHub mirror when jsDelivr fails", async () => {
    mockDownloadToUri
      .mockResolvedValueOnce({ uri: `${STORED}.part`, status: 503 })
      .mockImplementationOnce(async (_remote, local) => {
        mockNativeFiles.set(local, { size: 1 });
        return { uri: local, status: 200 };
      });
    await readPackJson(BASE, "text.json");
    expect(downloads().at(-1)).toEqual([`${MIRROR}/text.json`, `${STORED}.part`]);
    expect(report).not.toHaveBeenCalled();
  });

  it("reports once when every source fails, and stores nothing", async () => {
    mockDownloadToUri.mockRejectedValue(new Error("Network request failed"));
    await expect(readPackJson(BASE, "text.json")).rejects.toThrow("Network request failed");
    expect(mockDownloadToUri).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ contentKind: "indopak_mushaf", contentKey: "indopak:text.json" }),
    );
    expect(mockNativeFiles.has(STORED)).toBe(false);
  });

  it("drops a corrupt stored file so the next read downloads it again", async () => {
    mockNativeFiles.set(STORED, { size: 10 });
    mockFileText.mockResolvedValue("{truncated");
    await expect(readPackJson(BASE, "text.json")).rejects.toThrow();
    expect(mockDeletePath).toHaveBeenCalledWith(STORED);
  });

  it("shares one download between callers asking for the same file at once", async () => {
    const [a, b] = await Promise.all([
      readPackJson(BASE, "text.json"),
      readPackJson(BASE, "text.json"),
    ]);
    expect(a).toEqual({ version: 1 });
    expect(b).toEqual({ version: 1 });
    expect(mockDownloadToUri).toHaveBeenCalledTimes(1);
  });

  it("drops a stored text the parser rejects, and passes the parser's error on", async () => {
    const stored = STORED.replace("text.json", "imlaei.txt");
    mockNativeFiles.set(stored, { size: 10 });
    mockFileText.mockResolvedValue("<html>captive portal</html>");
    const parse = () => {
      throw new Error("not a Tanzil file");
    };
    await expect(readPackText(BASE, "imlaei.txt", parse)).rejects.toThrow("not a Tanzil file");
    expect(mockNativeFiles.has(stored)).toBe(false);
  });

  it("names the open font mirror as the source when a QPC V1 page font fails", async () => {
    mockDownloadToUri.mockRejectedValue(new Error("Network request failed"));
    const base = "https://cdn.jsdelivr.net/gh/nuqayah/qpc-fonts@master/mushaf";
    await expect(packFontUri(base, "QCF_P001.TTF")).rejects.toThrow("Network request failed");
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ sourceProvider: "nuqayah/qpc-fonts" }),
    );
  });

  it("passes the read error on even when dropping the bad file fails too", async () => {
    mockNativeFiles.set(STORED, { size: 10 });
    mockFileText.mockResolvedValue("{truncated");
    mockDeletePath.mockImplementationOnce(() => {
      throw new Error("read-only");
    });
    await expect(readPackJson(BASE, "text.json")).rejects.toThrow(SyntaxError);
  });

  it("drops one stored file on request", async () => {
    mockNativeFiles.set(STORED, { size: 10 });
    await dropStoredPackFile(BASE, "text.json");
    expect(mockNativeFiles.has(STORED)).toBe(false);
  });

  it("refuses when the device has no documents directory", async () => {
    mockNativeFileStore.documentDir = null;
    await expect(readPackJson(BASE, "text.json")).rejects.toThrow("No documents directory");
  });

  it("has nothing to drop, size or delete without a documents directory", async () => {
    mockNativeFileStore.documentDir = null;
    await dropStoredPackFile(BASE, "text.json");
    await expect(storedPackBytes()).resolves.toBe(0);
    await deleteStoredPack();
    expect(mockDeletePath).not.toHaveBeenCalled();
  });

  it("reads a text file as stored, without parsing it", async () => {
    mockNativeFiles.set(STORED.replace("text.json", "imlaei.txt"), { size: 10 });
    mockFileText.mockResolvedValue("1|1|text\n# notice");
    await expect(readPackText(BASE, "imlaei.txt")).resolves.toBe("1|1|text\n# notice");
    expect(mockDownloadToUri).not.toHaveBeenCalled();
  });

  it("serves the font from its stored file", async () => {
    const font = `file:///doc/munib-indopak/${packKey(BASE)}/indopak-nastaleeq.ttf`;
    await expect(packFontUri(BASE, "indopak-nastaleeq.ttf")).resolves.toBe(font);
  });

  describe("Offline data", () => {
    const ROOT = "file:///doc/munib-indopak/";

    it("sizes every stored pack, an older tag's folder too, and nothing else", async () => {
      mockNativeFiles.set(`${ROOT}a1/text.json`, { size: 10 });
      mockNativeFiles.set(`${ROOT}b2/layout-13.json`, { size: 5 });
      mockNativeFiles.set("file:///doc/munib-quran-morphology/qac.txt", { size: 100 });
      await expect(storedPackBytes()).resolves.toBe(15);
    });

    it("walks nested folders, counting entries it can't stat as 0", async () => {
      // The real listing returns one level; folders come back with or without a trailing slash.
      const entry = (uri: string, size: number | null, isDirectory = false): DirectoryEntry => ({
        name: uri.slice(uri.lastIndexOf("/") + 1),
        uri,
        size,
        isDirectory,
      });
      const tree: Record<string, DirectoryEntry[]> = {
        [ROOT]: [
          entry(`${ROOT}a1`, null, true),
          entry(`${ROOT}b2/`, null, true),
          entry(`${ROOT}unstatable.json`, null),
        ],
        [`${ROOT}a1/`]: [entry(`${ROOT}a1/text.json`, 10)],
        [`${ROOT}b2/`]: [entry(`${ROOT}b2/font.ttf`, 7)],
      };
      const list = jest
        .spyOn(nativeFileStoreMock, "listDirectory")
        .mockImplementation((dir: string) => tree[dir] ?? []);
      try {
        await expect(storedPackBytes()).resolves.toBe(17);
        expect(list).toHaveBeenCalledWith(`${ROOT}a1/`);
        expect(list).toHaveBeenCalledWith(`${ROOT}b2/`);
      } finally {
        list.mockRestore();
      }
    });

    it("reports 0 when the folder can't be read", async () => {
      mockNativeFileStore.directoriesExist = new Error("EACCES");
      await expect(storedPackBytes()).resolves.toBe(0);
    });

    it("reports nothing stored when the pack folder does not exist", async () => {
      mockNativeFileStore.directoriesExist = false;
      await expect(storedPackBytes()).resolves.toBe(0);
    });

    it("deletes the whole pack folder", async () => {
      mockNativeFiles.set(`${ROOT}a1/text.json`, { size: 10 });
      await deleteStoredPack();
      expect(mockDeletePath).toHaveBeenCalledWith(ROOT);
      expect(mockNativeFiles.size).toBe(0);
    });
  });
});

describe("Indo-Pak pack store (web without Cache Storage)", () => {
  usePlatform({ OS: "web" });

  it("reads straight from the network, and has nothing to drop, size or delete", async () => {
    const fetchMock = mockFetch(fakeResponse('{"version":6}'));
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 6 });
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}/text.json`);
    await expect(dropStoredPackFile(BASE, "text.json")).resolves.toBeUndefined();
    await expect(storedPackBytes()).resolves.toBe(0);
    await expect(deleteStoredPack()).resolves.toBeUndefined();
  });
});

describe("Indo-Pak pack store (web)", () => {
  usePlatform({ OS: "web" });
  let web: WebCacheFake;
  beforeEach(() => {
    web = installWebCache();
  });
  afterEach(() => web.restore());

  it("serves a stored response from Cache Storage", async () => {
    web.store.set(`${BASE}/text.json`, fakeCacheResponse({ body: '{"version":2}' }));
    const fetchMock = mockFetch();
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 2 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(web.caches.open).toHaveBeenCalledWith(WEB_INDOPAK_CACHE);
  });

  it("fetches a miss through the mirror and stores it under the pack URL", async () => {
    const fetchMock = mockFetch(
      fakeResponse("gone", { status: 404 }),
      fakeCacheResponse({ body: '{"version":3}' }),
    );
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 3 });
    expect(fetchMock).toHaveBeenLastCalledWith(`${MIRROR}/text.json`);
    expect(web.store.has(`${BASE}/text.json`)).toBe(true);
  });

  it("refetches an opaque entry that reads back empty", async () => {
    web.store.set(`${BASE}/text.json`, fakeCacheResponse({ type: "opaque" }));
    mockFetch(fakeCacheResponse({ body: '{"version":4}' }));
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 4 });
  });

  it("still serves the response when storing it fails (full disk)", async () => {
    mockFetch(fakeCacheResponse({ body: '{"version":5}' }));
    web.cache.put.mockRejectedValueOnce(new Error("QuotaExceededError"));
    await expect(readPackJson(BASE, "text.json")).resolves.toEqual({ version: 5 });
    expect(report).not.toHaveBeenCalled();
  });

  it("drops a stored response that no longer parses", async () => {
    web.store.set(`${BASE}/text.json`, fakeCacheResponse({ body: "{truncated" }));
    await expect(readPackJson(BASE, "text.json")).rejects.toThrow();
    expect(web.store.has(`${BASE}/text.json`)).toBe(false);
  });

  it("reads a text file through Cache Storage", async () => {
    mockFetch(fakeCacheResponse({ body: "1|1|text" }));
    await expect(readPackText(BASE, "imlaei.txt")).resolves.toBe("1|1|text");
    expect(web.store.has(`${BASE}/imlaei.txt`)).toBe(true);
  });

  it("registers the font from a blob URL of the stored response", async () => {
    mockFetch(fakeCacheResponse());
    await expect(packFontUri(BASE, "indopak-nastaleeq.ttf")).resolves.toBe("blob:fake-1");
  });

  it("reports when every source fails", async () => {
    mockFetch(fakeResponse("down", { status: 500 }));
    await expect(readPackJson(BASE, "layout-13.json")).rejects.toThrow("HTTP 500");
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ contentKey: "indopak:layout-13.json", httpStatus: 500 }),
    );
  });

  describe("Offline data", () => {
    it("sizes the stored responses in the pack bucket", async () => {
      web.store.set(`${BASE}/text.json`, fakeCacheResponse({ body: "12345" }));
      web.store.set(`${BASE}/indopak-nastaleeq.ttf`, fakeCacheResponse({ body: "123" }));
      // An opaque entry's size can't be read: it is left out.
      web.store.set(`${BASE}/opaque.json`, fakeCacheResponse({ body: "999999", type: "opaque" }));
      await expect(storedPackBytes()).resolves.toBe(8);
      expect(web.caches.open).toHaveBeenCalledWith(WEB_INDOPAK_CACHE);
    });

    it("deletes the pack bucket", async () => {
      await deleteStoredPack();
      expect(web.caches.delete).toHaveBeenCalledWith(WEB_INDOPAK_CACHE);
    });
  });
});
