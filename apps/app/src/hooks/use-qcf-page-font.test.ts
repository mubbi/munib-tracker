import { act, renderHook } from "@testing-library/react-native";

import { QCF_BSML_FONT_FAMILY, qcfPageFontFamily } from "@/lib/arabic-fonts";
import { isMushafPageFontReady, loadQcfBsmlFont, loadQcfPageFont } from "@/lib/qcf-font-cache";
import { deferred } from "@/test-support/async";
import { installWindowEvents } from "@/test-support/browser";
import { usePlatform } from "@/test-support/platform";

import { useQcfPageFont } from "./use-qcf-page-font";

jest.mock("@/lib/qcf-font-cache", () => ({
  isMushafPageFontReady: jest.fn(() => false),
  loadQcfBsmlFont: jest.fn(async () => undefined),
  loadQcfPageFont: jest.fn(async () => undefined),
}));

const isReady = isMushafPageFontReady as jest.Mock;

async function setup(page: number, needsBsml?: boolean) {
  const hook = await renderHook(
    (props: { page: number }) => useQcfPageFont(props.page, needsBsml),
    {
      initialProps: { page },
    },
  );
  await act(async () => {
    await Promise.resolve();
  });
  return hook;
}

beforeEach(() => {
  jest.clearAllMocks();
  isReady.mockReturnValue(false);
});

describe("useQcfPageFont", () => {
  it("is ready immediately when the page font is cached", async () => {
    isReady.mockReturnValue(true);
    const { result } = await setup(3);
    expect(result.current).toEqual({
      ready: true,
      failed: false,
      retry: expect.any(Function),
      fontFamily: qcfPageFontFamily(3),
      basmalaFontFamily: QCF_BSML_FONT_FAMILY,
    });
    expect(loadQcfPageFont).not.toHaveBeenCalled();
  });

  it("loads the page font then becomes ready", async () => {
    const { result } = await setup(4);
    expect(loadQcfPageFont).toHaveBeenCalledWith(4);
    expect(loadQcfBsmlFont).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(true);
  });

  it("also loads the basmala font when needed", async () => {
    await setup(1, true);
    expect(loadQcfBsmlFont).toHaveBeenCalled();
  });

  it("is not ready while the font loads", async () => {
    const pending = deferred<void>();
    (loadQcfPageFont as jest.Mock).mockReturnValueOnce(pending.promise);
    const { result } = await setup(5);
    expect(result.current.ready).toBe(false);
    await act(async () => pending.resolve());
    expect(result.current.ready).toBe(true);
  });

  it("ignores a load that finishes after switching pages", async () => {
    const pending = deferred<void>();
    (loadQcfPageFont as jest.Mock)
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = await setup(6);
    await rerender({ page: 7 });
    await act(async () => pending.resolve());
    expect(result.current.ready).toBe(false);
    expect(result.current.fontFamily).toBe(qcfPageFontFamily(7));
  });

  it("ignores a failure that arrives after switching pages", async () => {
    const pending = deferred<void>();
    (loadQcfPageFont as jest.Mock)
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = await setup(9);
    await rerender({ page: 10 });
    await act(async () => pending.reject(new Error("network")));
    expect(result.current).toMatchObject({ ready: false, failed: false });
  });

  it("reports a failed load and loads again on retry", async () => {
    (loadQcfPageFont as jest.Mock).mockRejectedValueOnce(new Error("network"));
    const { result } = await setup(8);
    expect(result.current).toMatchObject({ ready: false, failed: true });
    await act(async () => result.current.retry());
    expect(loadQcfPageFont).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ ready: true, failed: false });
  });

  it("loads nothing while disabled (another print draws the page)", async () => {
    const { result } = await renderHook(() => useQcfPageFont(6, true, false));
    await act(async () => {
      await Promise.resolve();
    });
    expect(loadQcfPageFont).not.toHaveBeenCalled();
    expect(loadQcfBsmlFont).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(false);
  });
});

describe("useQcfPageFont (web)", () => {
  usePlatform({ OS: "web" });

  it("loads again by itself when the connection is back, and stops listening on unmount", async () => {
    const browser = installWindowEvents();
    try {
      (loadQcfPageFont as jest.Mock).mockRejectedValueOnce(new Error("network"));
      const { result, unmount } = await setup(11);
      expect(result.current.failed).toBe(true);
      expect(browser.listeners.has("online")).toBe(true);
      await act(async () => browser.listeners.get("online")?.());
      expect(loadQcfPageFont).toHaveBeenCalledTimes(2);
      expect(result.current).toMatchObject({ ready: true, failed: false });
      expect(browser.listeners.has("online")).toBe(false);
      await unmount();
    } finally {
      browser.restore();
    }
  });
});
