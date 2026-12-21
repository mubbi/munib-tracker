import * as Font from "expo-font";

import {
  __resetIndoPakPackForTests,
  ensurePackFace,
  forgetIndoPakPack,
  type IndoPakManifest,
  isPackFaceLoaded,
  loadImlaeiText,
  loadPackLayout,
  loadPackText,
  packBaseUrl,
} from "@/lib/indopak/pack";
import {
  dropStoredPackFile,
  packFontUri,
  readPackJson,
  readPackText,
} from "@/lib/indopak/pack-store";
import { buildIndoPakPack, buildTanzilText } from "@/test-support/fixtures/quran";

jest.mock("@/lib/indopak/pack-store", () => ({
  readPackJson: jest.fn(),
  readPackText: jest.fn(),
  packFontUri: jest.fn(),
  dropStoredPackFile: jest.fn(async () => undefined),
}));
jest.mock("expo-font", () => ({ loadAsync: jest.fn(async () => undefined) }));

const readJson = jest.mocked(readPackJson);
const readText = jest.mocked(readPackText);
const fontUri = jest.mocked(packFontUri);
const dropFile = jest.mocked(dropStoredPackFile);
const loadFont = jest.mocked(Font.loadAsync);
const BASE = "https://cdn.jsdelivr.net/gh/o/r@v1";
const PACK_URL = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;

const MANIFEST: IndoPakManifest = {
  version: 2,
  files: {
    texts: { nastaleeq: { path: "text-nastaleeq.json" } },
    fonts: { nastaleeq: { path: "indopak-nastaleeq.ttf" } },
    layouts: { "indopak-15": { path: "layout-indopak-15.json" } },
  },
};

/**
 * Serve a v2 manifest (with `files` overrides) and, by path, the files it names
 * (objects as JSON, strings as is), through the loader's own parser.
 */
function hostManifest(
  files: Partial<IndoPakManifest["files"]> = {},
  served: Record<string, unknown> = {},
  version = 2,
) {
  readJson.mockImplementation(async (_base, path) => {
    if (path === "manifest.json") return { version, files: { ...MANIFEST.files, ...files } };
    throw new Error(`unexpected ${path}`);
  });
  readText.mockImplementation(async (_base, path, parse) => {
    if (!(path in served)) throw new Error(`unexpected ${path}`);
    const value = served[path];
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    return parse ? parse(raw) : raw;
  });
}

beforeEach(() => {
  __resetIndoPakPackForTests();
  readJson.mockReset();
  readText.mockReset();
  fontUri.mockReset();
  dropFile.mockClear();
  loadFont.mockClear();
  process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = BASE;
});

afterAll(() => {
  if (PACK_URL === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
  else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = PACK_URL;
});

describe("loadImlaeiText", () => {
  it("parses the verbatim Tanzil file the manifest names, once", async () => {
    hostManifest(
      { imlaei: { path: "imlaei-tanzil-simple.txt" } },
      { "imlaei-tanzil-simple.txt": buildTanzilText() },
    );
    const text = await loadImlaeiText();
    expect(text.get("2:1")).toBe("t2_1");
    expect(readText).toHaveBeenCalledWith(BASE, "imlaei-tanzil-simple.txt", expect.any(Function));
    await loadImlaeiText();
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it("fails clearly for a pack built without the Imla'i text", async () => {
    hostManifest();
    await expect(loadImlaeiText()).rejects.toThrow("no Imla'i text");
  });

  it("forgets a failed download so a retry fetches again", async () => {
    hostManifest({ imlaei: { path: "imlaei.txt" } }, { "imlaei.txt": buildTanzilText() });
    readText.mockRejectedValueOnce(new Error("offline"));
    await expect(loadImlaeiText()).rejects.toThrow("offline");
    await expect(loadImlaeiText()).resolves.toHaveProperty("size", 6236);
  });

  it("rejects an incomplete file through the store's parser (so the store drops it)", async () => {
    hostManifest(
      { imlaei: { path: "imlaei.txt" } },
      { "imlaei.txt": buildTanzilText({ ayahCount: 100 }) },
    );
    await expect(loadImlaeiText()).rejects.toThrow("expected 6236 ayahs, found 100");
  });

  it("needs a pack URL", async () => {
    delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    await expect(loadImlaeiText()).rejects.toThrow("EXPO_PUBLIC_INDOPAK_PACK_URL is not set");
  });
});

describe("packBaseUrl", () => {
  it("is the configured pack URL", () => {
    expect(packBaseUrl()).toBe(BASE);
  });

  it("throws in a build without a pack", () => {
    delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    expect(() => packBaseUrl()).toThrow("EXPO_PUBLIC_INDOPAK_PACK_URL is not set");
  });
});

describe("forgetIndoPakPack", () => {
  it("reads every file again after the stored pack is deleted, but keeps registered faces", async () => {
    const { text } = buildIndoPakPack();
    hostManifest({}, { "text-nastaleeq.json": text });
    fontUri.mockResolvedValue("file:///pack/indopak-nastaleeq.ttf");
    await loadPackText("nastaleeq");
    await ensurePackFace("nastaleeq");
    forgetIndoPakPack();
    await loadPackText("nastaleeq");
    await ensurePackFace("nastaleeq");
    expect(readJson).toHaveBeenCalledTimes(2);
    expect(readText).toHaveBeenCalledTimes(2);
    expect(loadFont).toHaveBeenCalledTimes(1);
    expect(isPackFaceLoaded("nastaleeq")).toBe(true);
  });
});

describe("manifest", () => {
  it("rejects a pack from an older builder instead of misreading it", async () => {
    hostManifest({}, {}, 1);
    await expect(loadPackText("nastaleeq")).rejects.toThrow(
      "manifest version 1 — rebuild the pack",
    );
  });
});

describe("loadPackText / loadPackLayout", () => {
  const { text, layout } = buildIndoPakPack();

  it("read the files the manifest names, once per script and print", async () => {
    hostManifest({}, { "text-nastaleeq.json": text, "layout-indopak-15.json": layout });
    await expect(loadPackText("nastaleeq")).resolves.toEqual(text);
    await expect(loadPackLayout("indopak-15")).resolves.toEqual(layout);
    await loadPackText("nastaleeq");
    await loadPackLayout("indopak-15");
    // manifest + text + layout: every file is read once.
    expect(readJson).toHaveBeenCalledTimes(1);
    expect(readText).toHaveBeenCalledTimes(2);
    expect(readText).toHaveBeenCalledWith(BASE, "layout-indopak-15.json", expect.any(Function));
  });

  it("refuse a file of the wrong shape (another print's layout, an empty text)", async () => {
    hostManifest(
      {},
      {
        "text-nastaleeq.json": { version: 2, words: [], ayahs: [] },
        "layout-indopak-15.json": { ...layout, id: "indopak-13" },
      },
    );
    await expect(loadPackText("nastaleeq")).rejects.toThrow("the nastaleeq text is malformed");
    await expect(loadPackLayout("indopak-15")).rejects.toThrow(
      "the indopak-15 layout is malformed",
    );
  });

  it("name what the hosted pack lacks", async () => {
    hostManifest();
    await expect(loadPackText("qpc-v4")).rejects.toThrow("has no qpc-v4 text");
    await expect(loadPackLayout("indopak-9")).rejects.toThrow("has no indopak-9 layout");
  });
});

describe("ensurePackFace", () => {
  it("registers a script's face under its family, once", async () => {
    hostManifest({ fonts: { "dk-indopak": { path: "dk-indopak.otf" } } });
    fontUri.mockResolvedValue("file:///pack/dk-indopak.otf");
    expect(isPackFaceLoaded("dk-indopak")).toBe(false);
    await ensurePackFace("dk-indopak");
    await ensurePackFace("dk-indopak");
    expect(fontUri).toHaveBeenCalledWith(BASE, "dk-indopak.otf");
    expect(loadFont).toHaveBeenCalledTimes(1);
    expect(loadFont).toHaveBeenCalledWith({ DigitalKhattIndoPak: "file:///pack/dk-indopak.otf" });
    expect(isPackFaceLoaded("dk-indopak")).toBe(true);
  });

  it("drops the stored face when the font loader rejects it, so a retry downloads again", async () => {
    hostManifest();
    fontUri.mockResolvedValue("file:///pack/indopak-nastaleeq.ttf");
    loadFont.mockRejectedValueOnce(new Error("bad font"));
    await expect(ensurePackFace("nastaleeq")).rejects.toThrow("bad font");
    expect(dropFile).toHaveBeenCalledWith(BASE, "indopak-nastaleeq.ttf");
    expect(isPackFaceLoaded("nastaleeq")).toBe(false);
    await ensurePackFace("nastaleeq");
    expect(isPackFaceLoaded("nastaleeq")).toBe(true);
  });

  it("still fails with the loader's error when dropping the stored face fails too", async () => {
    hostManifest();
    fontUri.mockResolvedValue("file:///pack/indopak-nastaleeq.ttf");
    loadFont.mockRejectedValueOnce(new Error("bad font"));
    dropFile.mockRejectedValueOnce(new Error("disk busy"));
    await expect(ensurePackFace("nastaleeq")).rejects.toThrow("bad font");
    expect(isPackFaceLoaded("nastaleeq")).toBe(false);
  });

  it("fails without registering when the pack has no face for the script", async () => {
    hostManifest({ fonts: {} });
    await expect(ensurePackFace("nastaleeq")).rejects.toThrow("has no nastaleeq face");
    expect(loadFont).not.toHaveBeenCalled();
    expect(isPackFaceLoaded("nastaleeq")).toBe(false);
  });
});
