import { fireEvent, render, screen } from "@testing-library/react-native";
import { Text, View } from "react-native";

import { type MushafMeasureLine, useMushafLineFit } from "@/hooks/use-mushaf-line-fit";
import { flattenStyle } from "@/test-support/style";

type HarnessProps = {
  cacheKey: string;
  lines: ReadonlyArray<MushafMeasureLine>;
  enabled?: boolean;
  wordGapRatio?: number;
};

/** A page column: the hook's measuring layer inside, and its fit printed below. */
function Harness({ enabled = true, ...props }: HarnessProps) {
  const { fit, onColumnLayout, measureLayer } = useMushafLineFit({
    fontFamily: "TestFace",
    lineHeightRatio: 2,
    enabled,
    ...props,
  });
  return (
    <View testID="column" onLayout={onColumnLayout}>
      {measureLayer}
      <Text testID="fit">{fit ? `${fit.fontSize}/${fit.lineHeight}` : "none"}</Text>
    </View>
  );
}

const hidden = { includeHiddenElements: true };
const fitText = () => screen.getByTestId("fit").props.children as string;
const measureOf = (index: number) => screen.queryByTestId(`mushaf-measure-${index}`, hidden);

async function layoutColumn(width: number) {
  await fireEvent(screen.getByTestId("column"), "layout", {
    nativeEvent: { layout: { width, height: 600 } },
  });
}

async function measureLine(index: number, width: number) {
  const node = measureOf(index);
  if (!node) throw new Error(`line ${index} has no measure`);
  await fireEvent(node, "layout", { nativeEvent: { layout: { width, height: 40 } } });
}

describe("useMushafLineFit", () => {
  it("measures glyph lines as one run and word lines word by word, then fits them", async () => {
    await render(
      <Harness cacheKey="glyph:1" lines={["ﭑﭒ ﭓ", null, ["a", "b"]]} wordGapRatio={0.5} />,
    );
    // Nothing is measured before the column has a width.
    expect(measureOf(0)).toBeNull();
    await layoutColumn(300);

    const run = measureOf(0);
    expect(run?.props.children).toBe("ﭑﭒ ﭓ");
    expect(measureOf(1)).toBeNull(); // a banner / basmala slot
    expect(flattenStyle(measureOf(2)?.props.style).columnGap).toBe(10);

    await measureLine(0, 150);
    expect(fitText()).toBe("none"); // still waiting for line 2
    await measureLine(2, 100);
    // 300 × 0.985 / 150 × 20 → 39; line height × 2.
    expect(fitText()).toBe("39/78");
    // Fitted: the measuring layer is gone.
    expect(measureOf(0)).toBeNull();
  });

  it("ignores a column resize under a pixel, and refits on a real one", async () => {
    await render(<Harness cacheKey="resize:1" lines={["x"]} />);
    await layoutColumn(300);
    await measureLine(0, 150);
    expect(fitText()).toBe("39/78");
    await layoutColumn(300.4);
    expect(fitText()).toBe("39/78");
    await layoutColumn(200);
    expect(fitText()).toBe("26/52");
  });

  it("reuses a page's measured widths when it comes back, and measures a new page", async () => {
    const view = await render(<Harness cacheKey="turn:1" lines={["x"]} />);
    await layoutColumn(300);
    await measureLine(0, 150);

    // A new page: measured from scratch.
    await view.rerender(<Harness cacheKey="turn:2" lines={["y"]} />);
    expect(fitText()).toBe("none");
    expect(measureOf(0)).not.toBeNull();
    await measureLine(0, 100);
    expect(fitText()).toBe("59/118");

    // Back to page 1: its widths are remembered, so it fits at once.
    await view.rerender(<Harness cacheKey="turn:1" lines={["x"]} />);
    expect(fitText()).toBe("39/78");
    expect(measureOf(0)).toBeNull();
  });

  it("drops a half-measured page's widths when the page changes", async () => {
    const view = await render(<Harness cacheKey="half:1" lines={["a", "b"]} />);
    await layoutColumn(300);
    await measureLine(0, 150);
    await view.rerender(<Harness cacheKey="half:2" lines={["c", "d"]} />);
    // Only line 1 of the new page is measured: line 0's old width must not count.
    await measureLine(1, 150);
    expect(fitText()).toBe("none");
    await measureLine(0, 100);
    expect(fitText()).toBe("39/78");
  });

  it("measures nothing until the face is ready, or when the page has no text lines", async () => {
    const view = await render(<Harness cacheKey="off:1" lines={["x"]} enabled={false} />);
    await layoutColumn(300);
    expect(measureOf(0)).toBeNull();
    await view.rerender(<Harness cacheKey="off:2" lines={[null, null]} />);
    expect(measureOf(0)).toBeNull();
    expect(fitText()).toBe("none");
  });

  it("keeps only the 64 most recently measured pages", async () => {
    const view = await render(<Harness cacheKey="lru:0" lines={["x"]} />);
    await layoutColumn(300);
    await measureLine(0, 150);
    for (let page = 1; page <= 64; page += 1) {
      await view.rerender(<Harness cacheKey={`lru:${page}`} lines={["x"]} />);
      await measureLine(0, 150);
    }
    // Page 1 is still remembered; page 0 (the oldest of 65) has to be measured again.
    await view.rerender(<Harness cacheKey="lru:1" lines={["x"]} />);
    expect(fitText()).toBe("39/78");
    await view.rerender(<Harness cacheKey="lru:0" lines={["x"]} />);
    expect(fitText()).toBe("none");
    expect(measureOf(0)).not.toBeNull();
  });
});
