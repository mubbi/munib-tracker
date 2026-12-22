import * as Font from "expo-font";

import { type IndoPakManifest, loadIndoPakManifest, packBaseUrl } from "@/lib/indopak/pack";
import { dropStoredPackFile, packFontUri } from "@/lib/indopak/pack-store";
import { usePlatform } from "@/test-support/platform";

import {
  __resetGlyphPageFontsForTests,
  ensureGlyphPageFont,
  glyphPageFontFamily,
  isGlyphPageFontLoaded,
  QPC_V1_FONT_BASE,
} from "./glyph-page-fonts";

jest.mock("expo-font", () => ({
  loadAsync: jest.fn(async () => undefined),
  unloadAsync: jest.fn(async () => undefined),
}));
jest.mock("@/lib/indopak/pack-store", () => ({
  packFontUri: jest.fn(),
  dropStoredPackFile: jest.fn(async () => undefined),
}));
jest.mock("@/lib/indopak/pack", () => ({
  loadIndoPakManifest: jest.fn(),
  packBaseUrl: jest.fn(() => "https://pack"),
}));

const fontUri = jest.mocked(packFontUri);
const dropFile = jest.mocked(dropStoredPackFile);
const manifest = jest.mocked(loadIndoPakManifest);
const loadFont = jest.mocked(Font.loadAsync);
const unloadFont = jest.mocked(Font.unloadAsync);

function hostV4(formats: Record<string, string>) {
  const qpcV4Fonts = Object.fromEntries(
    Object.entries(formats).map(([format, dir]) => [format, { dir, pageCount: 604 }]),
  );
  manifest.mockResolvedValue({
    version: 2,
    files: { texts: {}, fonts: {}, layouts: {}, qpcV4Fonts },
  } as IndoPakManifest);
}

beforeEach(() => {
  __resetGlyphPageFontsForTests();
  jest.clearAllMocks();
  fontUri.mockImplementation(async (base, path) => `file:///${base.length}/${path}`);
});

describe("ensureGlyphPageFont", () => {
  usePlatform({ OS: "ios" });

  it("reads V1 page fonts from nuqayah, padded like its file names", async () => {
    await ensureGlyphPageFont("qpc-v1", 7);
    expect(fontUri).toHaveBeenCalledWith(QPC_V1_FONT_BASE, "QCF_P007.TTF");
    expect(loadFont).toHaveBeenCalledWith({ QPC1_P7: expect.any(String) });
    expect(isGlyphPageFontLoaded("qpc-v1", 7)).toBe(true);
    expect(manifest).not.toHaveBeenCalled();
  });

  it("reads V4 page fonts from the pack in the format this device draws", async () => {
    hostV4({ colrv1: "qpc-v4/colrv1", "ot-svg": "qpc-v4/ot-svg" });
    await ensureGlyphPageFont("qpc-v4", 12);
    expect(packBaseUrl).toHaveBeenCalled();
    expect(fontUri).toHaveBeenCalledWith("https://pack", "qpc-v4/ot-svg/p12.ttf");
    expect(isGlyphPageFontLoaded("qpc-v4", 12)).toBe(true);
  });

  it("fails, without registering, when no hosted V4 format draws here", async () => {
    hostV4({ colrv1: "qpc-v4/colrv1" });
    await expect(ensureGlyphPageFont("qpc-v4", 3)).rejects.toThrow("can draw");
    expect(loadFont).not.toHaveBeenCalled();
    expect(isGlyphPageFontLoaded("qpc-v4", 3)).toBe(false);
  });

  it("fails when the manifest hosts no V4 page fonts at all", async () => {
    manifest.mockResolvedValue({
      version: 2,
      files: { texts: {}, fonts: {}, layouts: {} },
    } as unknown as IndoPakManifest);
    await expect(ensureGlyphPageFont("qpc-v4", 5)).rejects.toThrow("can draw");
    expect(fontUri).not.toHaveBeenCalled();
  });

  it("shares one download between concurrent callers and skips registered pages", async () => {
    await Promise.all([ensureGlyphPageFont("qpc-v1", 1), ensureGlyphPageFont("qpc-v1", 1)]);
    await ensureGlyphPageFont("qpc-v1", 1);
    expect(loadFont).toHaveBeenCalledTimes(1);
  });

  it("retries a failed page on the next call", async () => {
    fontUri.mockRejectedValueOnce(new Error("offline"));
    await expect(ensureGlyphPageFont("qpc-v1", 2)).rejects.toThrow("offline");
    await expect(ensureGlyphPageFont("qpc-v1", 2)).resolves.toBeUndefined();
  });

  it("drops a stored font the loader rejects, so the next try downloads it again", async () => {
    loadFont.mockRejectedValueOnce(new Error("bad font"));
    await expect(ensureGlyphPageFont("qpc-v1", 4)).rejects.toThrow("bad font");
    expect(dropFile).toHaveBeenCalledWith(QPC_V1_FONT_BASE, "QCF_P004.TTF");
    expect(isGlyphPageFontLoaded("qpc-v1", 4)).toBe(false);
  });

  it("still rejects with the loader's error when dropping the stored file fails too", async () => {
    loadFont.mockRejectedValueOnce(new Error("bad font"));
    dropFile.mockRejectedValueOnce(new Error("disk busy"));
    await expect(ensureGlyphPageFont("qpc-v1", 5)).rejects.toThrow("bad font");
    expect(dropFile).toHaveBeenCalledWith(QPC_V1_FONT_BASE, "QCF_P005.TTF");
  });

  it("evicts a page even when unloading its font fails", async () => {
    unloadFont.mockRejectedValueOnce(new Error("not loaded"));
    for (let page = 1; page <= 9; page += 1) await ensureGlyphPageFont("qpc-v1", page);
    await Promise.resolve();
    expect(unloadFont).toHaveBeenCalledWith(glyphPageFontFamily("qpc-v1", 1));
    expect(isGlyphPageFontLoaded("qpc-v1", 1)).toBe(false);
    expect(isGlyphPageFontLoaded("qpc-v1", 9)).toBe(true);
  });

  it("keeps the 8 most recently used pages registered", async () => {
    for (let page = 1; page <= 8; page += 1) await ensureGlyphPageFont("qpc-v1", page);
    await ensureGlyphPageFont("qpc-v1", 1); // touch page 1: page 2 is now the oldest
    await ensureGlyphPageFont("qpc-v1", 9);
    await Promise.resolve();
    expect(unloadFont).toHaveBeenCalledWith(glyphPageFontFamily("qpc-v1", 2));
    expect(isGlyphPageFontLoaded("qpc-v1", 2)).toBe(false);
    expect(isGlyphPageFontLoaded("qpc-v1", 1)).toBe(true);
  });
});

describe("ensureGlyphPageFont (web)", () => {
  usePlatform({ OS: "web" });
  const added = new Set<unknown>();
  const revoke = jest.fn();
  const g = globalThis as Record<string, unknown>;
  const saved = { FontFace: g.FontFace, document: g.document, revoke: URL.revokeObjectURL };

  beforeEach(() => {
    added.clear();
    let blobs = 0;
    fontUri.mockImplementation(async () => `blob:page-${++blobs}`);
    g.FontFace = jest.fn().mockImplementation((family: string) => {
      const face = { family, load: async () => face };
      return face;
    });
    g.document = {
      fonts: {
        add: (face: unknown) => added.add(face),
        delete: (face: unknown) => added.delete(face),
      },
    };
    URL.revokeObjectURL = revoke;
    revoke.mockClear();
  });

  afterAll(() => {
    g.FontFace = saved.FontFace;
    g.document = saved.document;
    URL.revokeObjectURL = saved.revoke;
  });

  it("registers through FontFace, frees the blob URL, and removes evicted faces", async () => {
    for (let page = 1; page <= 9; page += 1) await ensureGlyphPageFont("qpc-v1", page);
    await Promise.resolve();
    expect(revoke).toHaveBeenCalledTimes(9);
    expect(revoke).toHaveBeenCalledWith("blob:page-1");
    // Page 1 was evicted: its FontFace left document.fonts instead of piling up.
    expect(added.size).toBe(8);
    expect(isGlyphPageFontLoaded("qpc-v1", 1)).toBe(false);
    expect(loadFont).not.toHaveBeenCalled();
    expect(unloadFont).not.toHaveBeenCalled();
  });
});
