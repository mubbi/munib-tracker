import * as Font from "expo-font";

import {
  __resetIndoPakPackForTests,
  ensurePackFace,
  type IndoPakManifest,
  isPackFaceLoaded,
  loadImlaeiText,
  loadPackLayout,
  loadPackText,
} from "@/lib/indopak/pack";
import { packFontUri, readPackJson, readPackText } from "@/lib/indopak/pack-store";
import { buildIndoPakPack, buildTanzilText } from "@/test-support/fixtures/quran";

jest.mock("@/lib/indopak/pack-store", () => ({
  readPackJson: jest.fn(),
  readPackText: jest.fn(),
  packFontUri: jest.fn(),
}));
jest.mock("expo-font", () => ({ loadAsync: jest.fn(async () => undefined) }));

const readJson = jest.mocked(readPackJson);
const readText = jest.mocked(readPackText);
const fontUri = jest.mocked(packFontUri);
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

/** Serve a v2 manifest (with `files` overrides) and, by path, the JSON files it names. */
function hostManifest(
  files: Partial<IndoPakManifest["files"]> = {},
  json: Record<string, unknown> = {},
  version = 2,
) {
  readJson.mockImplementation(async (_base, path) => {
    if (path === "manifest.json") return { version, files: { ...MANIFEST.files, ...files } };
    if (path in json) return json[path];
    throw new Error(`unexpected ${path}`);
  });
}

beforeEach(() => {
  __resetIndoPakPackForTests();
  readJson.mockReset();
  readText.mockReset();
  fontUri.mockReset();
  loadFont.mockClear();
  process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = BASE;
});

afterAll(() => {
  if (PACK_URL === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
  else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = PACK_URL;
});

describe("loadImlaeiText", () => {
  it("parses the verbatim Tanzil file the manifest names, once", async () => {
    hostManifest({ imlaei: { path: "imlaei-tanzil-simple.txt" } });
    readText.mockResolvedValue(buildTanzilText());
    const text = await loadImlaeiText();
    expect(text.get("2:1")).toBe("t2_1");
    expect(readText).toHaveBeenCalledWith(BASE, "imlaei-tanzil-simple.txt");
    await loadImlaeiText();
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it("fails clearly for a pack built without the Imla'i text", async () => {
    hostManifest();
    await expect(loadImlaeiText()).rejects.toThrow("no Imla'i text");
  });

  it("forgets a failed download so a retry fetches again", async () => {
    hostManifest({ imlaei: { path: "imlaei.txt" } });
    readText.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(buildTanzilText());
    await expect(loadImlaeiText()).rejects.toThrow("offline");
    await expect(loadImlaeiText()).resolves.toHaveProperty("size", 6236);
  });

  it("needs a pack URL", async () => {
    delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    await expect(loadImlaeiText()).rejects.toThrow("EXPO_PUBLIC_INDOPAK_PACK_URL is not set");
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
    await expect(loadPackText("nastaleeq")).resolves.toBe(text);
    await expect(loadPackLayout("indopak-15")).resolves.toBe(layout);
    await loadPackText("nastaleeq");
    await loadPackLayout("indopak-15");
    // manifest + text + layout: every file is read once.
    expect(readJson).toHaveBeenCalledTimes(3);
    expect(readJson).toHaveBeenCalledWith(BASE, "layout-indopak-15.json");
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

  it("fails without registering when the pack has no face for the script", async () => {
    hostManifest({ fonts: {} });
    await expect(ensurePackFace("nastaleeq")).rejects.toThrow("has no nastaleeq face");
    expect(loadFont).not.toHaveBeenCalled();
    expect(isPackFaceLoaded("nastaleeq")).toBe(false);
  });
});
