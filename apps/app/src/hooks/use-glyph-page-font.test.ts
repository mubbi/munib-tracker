import { act, renderHook } from "@testing-library/react-native";

import { QCF_BSML_FONT_FAMILY } from "@/lib/arabic-fonts";
import {
  ensureGlyphPageFont,
  type GlyphPackScript,
  isGlyphPageFontLoaded,
} from "@/lib/indopak/glyph-page-fonts";
import { isQcfBsmlFontLoaded, loadQcfBsmlFont } from "@/lib/qcf-font-cache";
import { deferred } from "@/test-support/async";
import { installWindowEvents } from "@/test-support/browser";
import { usePlatform } from "@/test-support/platform";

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
const isBsmlLoaded = jest.mocked(isQcfBsmlFontLoaded);

type Props = { script: GlyphPackScript | null; page: number };

async function setup(script: GlyphPackScript | null, page: number, needsBsml?: boolean) {
  const hook = await renderHook(
    (props: Props) => useGlyphPageFont(props.script, props.page, needsBsml),
    {
      initialProps: { script, page },
    },
  );
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

beforeEach(() => {
  jest.clearAllMocks();
  isLoaded.mockReturnValue(false);
  isBsmlLoaded.mockReturnValue(false);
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

  it("is ready at once when the page font and the basmala font are both registered", async () => {
    isLoaded.mockReturnValue(true);
    isBsmlLoaded.mockReturnValue(true);
    const { result } = await setup("qpc-v1", 4, true);
    expect(result.current.ready).toBe(true);
    expect(loadQcfBsmlFont).not.toHaveBeenCalled();
  });

  it("ignores a load that settles after switching pages", async () => {
    const first = deferred<void>();
    ensure.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = await setup("qpc-v1", 6);
    await rerender({ script: "qpc-v1", page: 7 });
    await act(async () => first.resolve());
    expect(result.current).toMatchObject({ ready: false, failed: false, fontFamily: "qpc-v1:7" });
  });

  it("ignores a failure that arrives after switching pages", async () => {
    const first = deferred<void>();
    ensure.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = await setup("qpc-v4", 8);
    await rerender({ script: "qpc-v4", page: 9 });
    await act(async () => first.reject(new Error("offline")));
    expect(result.current).toMatchObject({ ready: false, failed: false });
  });

  it("does nothing when off", async () => {
    const { result } = await setup(null, 1, true);
    expect(ensure).not.toHaveBeenCalled();
    expect(loadQcfBsmlFont).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ ready: false, failed: false, fontFamily: "" });
  });
});

describe("useGlyphPageFont (web)", () => {
  usePlatform({ OS: "web" });

  it("loads again by itself when the connection is back, and stops listening on unmount", async () => {
    const browser = installWindowEvents();
    try {
      ensure.mockRejectedValueOnce(new Error("offline"));
      const { result, unmount } = await setup("qpc-v1", 10);
      expect(result.current.failed).toBe(true);
      await act(async () => browser.listeners.get("online")?.());
      expect(ensure).toHaveBeenCalledTimes(2);
      expect(result.current).toMatchObject({ ready: true, failed: false });
      expect(browser.listeners.has("online")).toBe(false);
      await unmount();
    } finally {
      browser.restore();
    }
  });
});
