import { act, renderHook } from "@testing-library/react-native";

import { QCF_BSML_FONT_FAMILY } from "@/lib/arabic-fonts";
import {
  ensureGlyphPageFont,
  type GlyphPackScript,
  isGlyphPageFontLoaded,
} from "@/lib/indopak/glyph-page-fonts";
import { loadQcfBsmlFont } from "@/lib/qcf-font-cache";

import { useGlyphPageFont } from "./use-glyph-page-font";

jest.mock("@/lib/indopak/glyph-page-fonts", () => ({
  ensureGlyphPageFont: jest.fn(async () => undefined),
  glyphPageFontFamily: (script: string, page: number) => `${script}:${page}`,
  isGlyphPageFontLoaded: jest.fn(() => false),
}));
jest.mock("@/lib/qcf-font-cache", () => ({
  isQcfBsmlFontLoaded: jest.fn(() => false),
  loadQcfBsmlFont: jest.fn(async () => undefined),
}));

const ensure = jest.mocked(ensureGlyphPageFont);
const isLoaded = jest.mocked(isGlyphPageFontLoaded);

async function setup(script: GlyphPackScript | null, page: number, needsBsml?: boolean) {
  const hook = await renderHook(() => useGlyphPageFont(script, page, needsBsml));
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

beforeEach(() => {
  jest.clearAllMocks();
  isLoaded.mockReturnValue(false);
});

describe("useGlyphPageFont", () => {
  it("is ready at once for a registered page font", async () => {
    isLoaded.mockReturnValue(true);
    const { result } = await setup("qpc-v1", 3);
    expect(result.current).toEqual({
      ready: true,
      failed: false,
      retry: expect.any(Function),
      fontFamily: "qpc-v1:3",
      basmalaFontFamily: QCF_BSML_FONT_FAMILY,
    });
    expect(ensure).not.toHaveBeenCalled();
  });

  it("loads the print's page font, plus the shared basmala font when the page has one", async () => {
    const { result } = await setup("qpc-v4", 2, true);
    expect(ensure).toHaveBeenCalledWith("qpc-v4", 2);
    expect(loadQcfBsmlFont).toHaveBeenCalled();
    expect(result.current.ready).toBe(true);
  });

  it("reports a failure and loads again on retry", async () => {
    ensure.mockRejectedValueOnce(new Error("offline"));
    const { result } = await setup("qpc-v1", 5);
    expect(result.current).toMatchObject({ ready: false, failed: true });
    await act(async () => {
      result.current.retry();
      await Promise.resolve();
    });
    expect(ensure).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ ready: true, failed: false });
  });

  it("does nothing when off", async () => {
    const { result } = await setup(null, 1, true);
    expect(ensure).not.toHaveBeenCalled();
    expect(loadQcfBsmlFont).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ ready: false, failed: false, fontFamily: "" });
  });
});
