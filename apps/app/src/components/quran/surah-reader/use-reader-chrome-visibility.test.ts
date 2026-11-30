import { act, renderHook } from "@testing-library/react-native";
import type { LayoutChangeEvent } from "react-native";
import { useReaderChromeVisibility } from "@/components/quran/surah-reader/use-reader-chrome-visibility";
import { Spacing } from "@/constants/theme";

function layout(y: number, height: number): LayoutChangeEvent {
  return { nativeEvent: { layout: { x: 0, y, width: 100, height } } } as LayoutChangeEvent;
}

async function setup(showTajweed = true) {
  return await renderHook(
    (props: { showTajweed: boolean }) => useReaderChromeVisibility(props.showTajweed),
    {
      initialProps: { showTajweed },
    },
  );
}

describe("useReaderChromeVisibility", () => {
  it("starts with both bars hidden and the scroll ref at 0", async () => {
    const { result } = await setup();
    expect(result.current.toolbarVisible).toBe(false);
    expect(result.current.tajweedBarVisible).toBe(false);
    expect(result.current.scrollYRef.current).toBe(0);
  });

  it("shows the toolbar once the header card scrolls past and hides it on scroll back", async () => {
    const { result } = await setup(false);
    await act(async () => result.current.onHeaderCardLayout(layout(0, 200)));
    const threshold = 200 - Spacing.four;

    await act(async () => result.current.onScrollOffset(threshold));
    expect(result.current.toolbarVisible).toBe(false);
    expect(result.current.scrollYRef.current).toBe(threshold);

    await act(async () => result.current.onScrollOffset(threshold + 1));
    expect(result.current.toolbarVisible).toBe(true);
    // Same state again keeps the previous value.
    await act(async () => result.current.onScrollOffset(threshold + 5));
    expect(result.current.toolbarVisible).toBe(true);

    await act(async () => result.current.onScrollOffset(0));
    expect(result.current.toolbarVisible).toBe(false);
  });

  it("clamps the toolbar threshold at 0 for a header shorter than the spacing", async () => {
    const { result } = await setup(false);
    await act(async () => result.current.onHeaderCardLayout(layout(0, 1)));
    await act(async () => result.current.onScrollOffset(1));
    expect(result.current.toolbarVisible).toBe(true);
  });

  it("never shows the tajweed bar before the legend has been laid out", async () => {
    const { result } = await setup(true);
    await act(async () => result.current.onScrollOffset(10_000));
    expect(result.current.tajweedBarVisible).toBe(false);
  });

  it("shows the tajweed bar once the legend scrolls past", async () => {
    const { result } = await setup(true);
    await act(async () => result.current.onTajweedLegendLayout(layout(300, 100)));
    expect(result.current.tajweedBarVisible).toBe(false);

    await act(async () => result.current.onScrollOffset(400 - Spacing.four + 1));
    expect(result.current.tajweedBarVisible).toBe(true);

    await act(async () => result.current.onScrollOffset(10));
    expect(result.current.tajweedBarVisible).toBe(false);
  });

  it("shows the tajweed bar immediately when the legend lays out above the current offset", async () => {
    const { result } = await setup(true);
    await act(async () => result.current.onScrollOffset(500));
    await act(async () => result.current.onTajweedLegendLayout(layout(0, 10)));
    expect(result.current.tajweedBarVisible).toBe(true);
    // Re-laying out at the same place keeps it visible.
    await act(async () => result.current.onTajweedLegendLayout(layout(0, 10)));
    expect(result.current.tajweedBarVisible).toBe(true);
  });

  it("keeps the tajweed bar hidden while tajweed is off", async () => {
    const { result } = await setup(false);
    await act(async () => result.current.onScrollOffset(500));
    await act(async () => result.current.onTajweedLegendLayout(layout(0, 10)));
    expect(result.current.tajweedBarVisible).toBe(false);
    await act(async () => result.current.onScrollOffset(600));
    expect(result.current.tajweedBarVisible).toBe(false);
  });

  it("hides the bar when tajweed turns off and restores it when it turns back on past the legend", async () => {
    const { result, rerender } = await setup(true);
    await act(async () => result.current.onTajweedLegendLayout(layout(0, 50)));
    await act(async () => result.current.onScrollOffset(500));
    expect(result.current.tajweedBarVisible).toBe(true);

    await rerender({ showTajweed: false });
    expect(result.current.tajweedBarVisible).toBe(false);

    await rerender({ showTajweed: true });
    expect(result.current.tajweedBarVisible).toBe(true);
  });

  it("does not restore the bar on re-enable when the reader is above the legend", async () => {
    const { result, rerender } = await setup(false);
    await act(async () => result.current.onTajweedLegendLayout(layout(300, 100)));
    await act(async () => result.current.onScrollOffset(5));
    await rerender({ showTajweed: true });
    expect(result.current.tajweedBarVisible).toBe(false);
  });

  it("does not restore the bar on re-enable before the legend was measured", async () => {
    const { result, rerender } = await setup(false);
    await act(async () => result.current.onScrollOffset(500));
    await rerender({ showTajweed: true });
    expect(result.current.tajweedBarVisible).toBe(false);
  });
});
