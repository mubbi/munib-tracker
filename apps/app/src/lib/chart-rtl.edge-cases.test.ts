import {
  chartCoordinateStyle,
  progressFillTransformOrigin,
  progressRingArcPath,
  progressRingConicGradient,
  progressRingKnobOffset,
  progressRingKnobStyle,
  progressRingSweepAngle,
  progressSweepRtl,
  segmentedThumbAnchor,
  segmentedThumbOffset,
  segmentedTrackDirection,
  segmentProgressFilled,
} from "@/lib/chart-rtl";
import * as rtl from "@/lib/rtl";

function setRtl(value: boolean) {
  jest.spyOn(rtl, "isRTL").mockReturnValue(value);
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("chart-rtl defaults follow the reading direction", () => {
  it("locks charts to an LTR coordinate plane", () => {
    expect(chartCoordinateStyle).toEqual({ writingDirection: "ltr" });
  });

  it.each([
    [false, "0% 50%", "row", { left: 4 }],
    [true, "100% 50%", "row-reverse", { right: 4 }],
  ] as const)("rtl=%p → origin %s, track %s, thumb %p", (isRtl, origin, direction, anchor) => {
    setRtl(isRtl);
    expect(progressSweepRtl()).toBe(isRtl);
    expect(progressFillTransformOrigin()).toBe(origin);
    expect(segmentedTrackDirection()).toBe(direction);
    expect(segmentedThumbAnchor(4)).toEqual(anchor);
  });

  it("fills segments from the reading edge by default", () => {
    setRtl(false);
    expect(segmentProgressFilled(0, 5, 2)).toBe(true);
    expect(segmentProgressFilled(4, 5, 2)).toBe(false);
    setRtl(true);
    expect(segmentProgressFilled(4, 5, 2)).toBe(true);
    expect(segmentProgressFilled(0, 5, 2)).toBe(false);
  });

  it("moves the thumb toward the reading direction by default", () => {
    setRtl(false);
    expect(segmentedThumbOffset(2, 50, 4)).toBe(108);
    setRtl(true);
    expect(segmentedThumbOffset(2, 50, 4)).toBe(-108);
    expect(segmentedThumbOffset(0, 50, 4)).toBe(0);
  });

  it("sweeps the ring and places the knob by the default direction", () => {
    setRtl(true);
    expect(progressRingSweepAngle(0.25)).toBeCloseTo(-Math.PI / 2, 5);
    const offset = progressRingKnobOffset(100, 10, 0.25);
    expect(offset.translateX).toBeCloseTo(-45, 5);
    expect(offset.translateY).toBeCloseTo(0, 5);
  });

  it("builds the knob style anchored at the ring centre", () => {
    setRtl(false);
    const style = progressRingKnobStyle(100, 10, 0.25, 12);
    expect(style).toMatchObject({
      position: "absolute",
      left: 44,
      top: 44,
      width: 12,
      height: 12,
    });
    const [tx, ty] = style.transform as Array<Record<string, number>>;
    expect(tx?.translateX).toBeCloseTo(45, 5);
    expect(ty?.translateY).toBeCloseTo(0, 5);
    expect(progressRingKnobStyle(100, 10, 0.25, 12, true).transform).toEqual([
      { translateX: expect.closeTo(-45, 5) },
      { translateY: expect.closeTo(0, 5) },
    ]);
  });

  it("draws the arc path with the default sweep flag and large-arc flag", () => {
    setRtl(false);
    expect(progressRingArcPath(50, 50, 40, 0)).toBeNull();
    expect(progressRingArcPath(50, 50, 40, -1)).toBeNull();
    expect(progressRingArcPath(50, 50, 40, 0.25)).toMatch(/^M 50 10 A 40 40 0 0 1 /);
    expect(progressRingArcPath(50, 50, 40, 0.75)).toMatch(/^M 50 10 A 40 40 0 1 1 /);
    setRtl(true);
    expect(progressRingArcPath(50, 50, 40, 0.75)).toMatch(/^M 50 10 A 40 40 0 1 0 /);
  });

  it("builds the conic gradient for the default direction", () => {
    setRtl(false);
    expect(progressRingConicGradient("red", "grey", 0.5)).toBe(
      "conic-gradient(red 0deg 180deg, grey 180deg 360deg)",
    );
    setRtl(true);
    expect(progressRingConicGradient("red", "grey", 0.25)).toBe(
      "conic-gradient(grey 0deg 270deg, red 270deg 360deg)",
    );
  });
});
