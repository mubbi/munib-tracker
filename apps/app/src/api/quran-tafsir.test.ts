import { QuranCacheRepository } from "@/db";
import { DB_KEYS } from "@/db/keys";
import * as ossReport from "@/lib/report-oss-content-download-failure";
import { clearStaticJsonCache } from "@/lib/static-json-fetch";
import { fakeResponse, mockFetch, mockFetchByUrl } from "@/test-support/fetch";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { storedKeysUnder } from "@/test-support/storage";

import {
  ayahMapFromSpa5kPayload,
  fetchTafsirAyah,
  fetchTafsirSurah,
  fetchTafsirSurahWithFallback,
  isAlQuranCloudPayload,
  isSpa5kAyahPayload,
  isSpa5kSurahPayload,
  tafsirCacheEditionId,
} from "./quran-tafsir";

const SPA5K = "en-al-jalalayn";
const FAWAZ = "ar-tafsir-siraj";

// jest.setup.ts preloads this module graph, so report through a spy, not jest.mock.
const report = jest
  .spyOn(ossReport, "reportOssContentDownloadFailure")
  .mockImplementation(() => {});

beforeEach(async () => {
  clearStaticJsonCache();
  await QuranCacheRepository.clear();
  report.mockClear();
});

describe("tafsirCacheEditionId", () => {
  it.each([
    [SPA5K, `tafsir:${SPA5K}`],
    [`tafsir:${SPA5K}`, `tafsir:${SPA5K}`],
  ])("namespaces %p as %p", (input, expected) => {
    expect(tafsirCacheEditionId(input)).toBe(expected);
  });
});

describe("ayahMapFromSpa5kPayload", () => {
  it("parses an ayahs[] payload and drops blank text", () => {
    expect(
      ayahMapFromSpa5kPayload({
        ayahs: [
          { ayah: 1, surah: 1, text: " In the Name of God " },
          { ayah: 2, surah: 1, text: "  " },
        ],
      }),
    ).toEqual({ "1": "In the Name of God" });
  });

  it("accepts a bare array keyed by verse and skips unnumbered rows", () => {
    expect(ayahMapFromSpa5kPayload([{ verse: 4, text: "x" }, { text: "y" }, { verse: 5 }])).toEqual(
      { "4": "x" },
    );
  });

  it("treats a payload without ayahs as empty", () => {
    expect(ayahMapFromSpa5kPayload({})).toEqual({});
  });
});

describe("fetchTafsirSurah", () => {
  it("fetches a spa5k surah and caches it under the tafsir: prefix", async () => {
    const fetchMock = mockFetch(fakeResponse({ ayahs: [{ ayah: 1, text: "Praise" }] }));
    await expect(fetchTafsirSurah(SPA5K, 1)).resolves.toEqual({ "1": "Praise" });
    // Tracks upstream `main`: a pinned commit served `[]` for surahs filled in since.
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir/en-al-jalalayn/1.json",
    );
    await expect(QuranCacheRepository.get(`tafsir:${SPA5K}`, 1)).resolves.toEqual({
      "1": "Praise",
    });
  });

  it("fetches a fawaz edition from the chapter list", async () => {
    const fetchMock = mockFetch(
      fakeResponse({
        chapter: [
          { verse: 1, text: "بسم" },
          { verse: 2, text: " " },
        ],
      }),
    );
    await expect(fetchTafsirSurah(FAWAZ, 2)).resolves.toEqual({ "1": "بسم" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/editions/ara-sirajtafseer/2.json");
  });

  it("reads the fawaz quran list when chapter is absent", async () => {
    mockFetch(fakeResponse({ quran: [{ verse: 3, text: "نص" }] }));
    await expect(fetchTafsirSurah(FAWAZ, 3)).resolves.toEqual({ "3": "نص" });
  });

  it("returns cache hits without fetching", async () => {
    await QuranCacheRepository.set(`tafsir:${SPA5K}`, 4, { "1": "Cached tafsir" });
    const fetchMock = mockFetch(new Error("offline"));
    await expect(fetchTafsirSurah(SPA5K, 4)).resolves.toEqual({ "1": "Cached tafsir" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports and rejects an unknown edition", async () => {
    await expect(fetchTafsirSurah("nope", 1)).rejects.toThrow("Unknown tafsir edition: nope");
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "unknown_content" }));
  });

  it.each([
    ["spa5k", SPA5K, { ayahs: [] }],
    ["fawaz", FAWAZ, {}],
  ])("reports and rejects an empty %s payload", async (_label, edition, body) => {
    mockFetch(fakeResponse(body));
    await expect(fetchTafsirSurah(edition, 5)).rejects.toThrow("Empty payload");
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "empty_payload" }));
  });
});

describe("tafsir payload shape checks (MOB-SEC-7)", () => {
  it.each([
    [{ ayahs: [{ ayah: 1, surah: 1, text: "x" }] }, true],
    [[{ verse: 4, text: "x" }, { text: "y" }], true],
    [{}, true],
    [{ ayahs: "not rows" }, false],
    [{ ayahs: [{ ayah: "1", text: "x" }] }, false],
    [[{ ayah: 1, text: { html: "<b>x</b>" } }], false],
    [Array.from({ length: 287 }, (_, i) => ({ ayah: i + 1, text: "x" })), false],
    ["text", false],
    [null, false],
  ])("isSpa5kSurahPayload(%j) → %p", (data, expected) => {
    expect(isSpa5kSurahPayload(data)).toBe(expected);
  });

  it.each([
    [{ text: "x" }, true],
    [{}, true],
    [{ text: 5 }, false],
    [["x"], false],
  ])("isSpa5kAyahPayload(%j) → %p", (data, expected) => {
    expect(isSpa5kAyahPayload(data)).toBe(expected);
  });

  it("rejects and never caches a malformed surah from every mirror", async () => {
    const fetchMock = mockFetch(fakeResponse({ ayahs: [{ ayah: 1, text: ["injected"] }] }));
    await expect(fetchTafsirSurah(SPA5K, 10)).rejects.toThrow("Unexpected JSON shape");
    // jsDelivr, once more, then the GitHub raw mirror at the same ref.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[2]?.[0])).toBe(
      "https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir/en-al-jalalayn/10.json",
    );
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "parse_error" }));
    expect(await storedKeysUnder(DB_KEYS.quranEditionCache)).toEqual([]);
  });
});

describe("fetchTafsirSurah — empty or failed downloads", () => {
  const ID_JALALAYN = "in-tafsir-jalalayn";
  const cloud = (text: string) =>
    fakeResponse({ code: 200, data: { ayahs: [{ numberInSurah: 1, text }] } });

  it("asks jsDelivr once more, bypassing the HTTP cache, when the surah is empty", async () => {
    const fetchMock = mockFetch(fakeResponse([]), fakeResponse([{ ayah: 1, text: "Filled" }]));
    await expect(fetchTafsirSurah(ID_JALALAYN, 50)).resolves.toEqual({ "1": "Filled" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(fetchMock.mock.calls[0]?.[0]);
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ cache: "reload" });
    expect(report).not.toHaveBeenCalled();
  });

  it.each([
    ["empty", fakeResponse([])],
    ["unreachable", new Error("offline")],
  ])("reads the same work from alquran.cloud when spa5k is %s", async (_label, reply) => {
    const fetchMock = mockFetchByUrl({ tafsir_api: reply, "/50/id.jalalayn": cloud("Qaaf") });
    await expect(fetchTafsirSurah(ID_JALALAYN, 50)).resolves.toEqual({ "1": "Qaaf" });
    // jsDelivr twice, GitHub raw, then the other host.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await expect(QuranCacheRepository.get(`tafsir:${ID_JALALAYN}`, 50)).resolves.toEqual({
      "1": "Qaaf",
    });
  });

  it("rejects with the edition's own error when the other host fails too", async () => {
    mockFetchByUrl({ tafsir_api: fakeResponse([]) });
    await expect(fetchTafsirSurah(ID_JALALAYN, 51)).rejects.toThrow("Empty payload");
    expect(await storedKeysUnder(DB_KEYS.quranEditionCache)).toEqual([]);
  });

  it.each([
    [{ data: { ayahs: [{ numberInSurah: 1, text: "x" }] } }, true],
    [{ data: { ayahs: [{ numberInSurah: 1, text: 5 }] } }, false],
    [{ data: "not found" }, false],
    [null, false],
  ])("isAlQuranCloudPayload(%j) → %p", (data, expected) => {
    expect(isAlQuranCloudPayload(data)).toBe(expected);
  });
});

describe("fetchTafsirSurahWithFallback", () => {
  // Upstream has no text for most surahs of this Arabic edition.
  const PARTIAL = "tafsir-ibn-abi-hatim";
  const AR_DEFAULT = "ar-tafsir-muyassar";

  it("names the chosen edition when it has the surah", async () => {
    mockFetch(fakeResponse([{ ayah: 1, text: "Own" }]));
    await expect(fetchTafsirSurahWithFallback(PARTIAL, 2)).resolves.toEqual({
      editionId: PARTIAL,
      ayahs: { "1": "Own" },
    });
  });

  it("serves and names the language default when the chosen edition is empty", async () => {
    mockFetchByUrl({
      [`/${PARTIAL}/`]: fakeResponse([]),
      [`/${AR_DEFAULT}/`]: fakeResponse([{ ayah: 1, text: "Default" }]),
    });
    await expect(fetchTafsirSurahWithFallback(PARTIAL, 78)).resolves.toEqual({
      editionId: AR_DEFAULT,
      ayahs: { "1": "Default" },
    });
    // Never stored as if it were the chosen author's words.
    await expect(QuranCacheRepository.get(`tafsir:${PARTIAL}`, 78)).resolves.toBeNull();
  });

  it("keeps the connectivity error instead of trying other editions offline", async () => {
    const fetchMock = mockFetch(new TypeError("Network request failed"));
    await expect(fetchTafsirSurahWithFallback(PARTIAL, 79)).rejects.toThrow(
      "Network request failed",
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects when no edition of the language has the surah", async () => {
    mockFetch(fakeResponse([]));
    await expect(fetchTafsirSurahWithFallback(PARTIAL, 80)).rejects.toThrow("Empty payload");
  });

  it("rejects an unknown edition", async () => {
    await expect(fetchTafsirSurahWithFallback("nope", 1)).rejects.toThrow("Unknown tafsir");
  });
});

describe("fetchTafsirAyah", () => {
  it("answers from the surah map", async () => {
    mockFetch(fakeResponse({ ayahs: [{ ayah: 1, text: "One" }] }));
    await expect(fetchTafsirAyah(SPA5K, 6, 1)).resolves.toBe("One");
  });

  it("falls back to the spa5k single-ayah endpoint", async () => {
    mockFetchByUrl({
      "/7/2.json": fakeResponse({ text: " Two " }),
      "/7.json": fakeResponse({ ayahs: [{ ayah: 1, text: "One" }] }),
    });
    await expect(fetchTafsirAyah(SPA5K, 7, 2)).resolves.toBe("Two");
  });

  it.each([
    ["is blank", fakeResponse({ text: " " })],
    ["fails", new Error("offline")],
  ])("returns null when the single-ayah fallback %s", async (_label, reply) => {
    mockFetchByUrl({
      "/8/2.json": reply,
      "/8.json": fakeResponse({ ayahs: [{ ayah: 1, text: "One" }] }),
    });
    await expect(fetchTafsirAyah(SPA5K, 8, 2)).resolves.toBeNull();
  });

  it("has no single-ayah fallback for fawaz editions", async () => {
    mockFetch(fakeResponse({ chapter: [{ verse: 1, text: "واحد" }] }));
    await expect(fetchTafsirAyah(FAWAZ, 9, 2)).resolves.toBeNull();
  });
});

describe("fetchTafsirSurah — cacheQuranEditionsLocally (B1)", () => {
  afterEach(resetPreferences);

  it("persists the tafsir surah by default", async () => {
    mockFetch(fakeResponse({ ayahs: [{ ayah: 1, text: "Kept" }] }));
    await fetchTafsirSurah(SPA5K, 6);
    expect(await storedKeysUnder(DB_KEYS.quranEditionCache)).toHaveLength(1);
  });

  it("keeps the tafsir surah for the session only when the toggle is off", async () => {
    await setPreferences({ cacheQuranEditionsLocally: false });
    mockFetch(fakeResponse({ ayahs: [{ ayah: 1, text: "Session only" }] }));
    await expect(fetchTafsirSurah(SPA5K, 7)).resolves.toEqual({ "1": "Session only" });
    expect(await storedKeysUnder(DB_KEYS.quranEditionCache)).toEqual([]);
    await expect(QuranCacheRepository.get(`tafsir:${SPA5K}`, 7)).resolves.toEqual({
      "1": "Session only",
    });
  });
});
