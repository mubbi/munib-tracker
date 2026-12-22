import { fitMushafLines, MUSHAF_MEASURE_SIZE } from "@/lib/mushaf-line-fit";

const RATIO = 1.75;

describe("fitMushafLines", () => {
  it("sizes the page so its widest line spans the column", () => {
    const fit = fitMushafLines({ widths: [200, 190], columnWidth: 400, lineHeightRatio: RATIO });
    // 400 × 0.985 / 200 × 20 = 39.4 → floor.
    expect(fit?.fontSize).toBe(39);
    expect(fit?.lineHeight).toBe(Math.round(39 * RATIO));
  });

  it("stretches every full line flush, the widest barely at all", () => {
    const fit = fitMushafLines({ widths: [200, 190], columnWidth: 400, lineHeightRatio: RATIO });
    const target = 400 * 0.985;
    const scale = 39 / MUSHAF_MEASURE_SIZE;
    expect(fit?.stretch[0]).toBeCloseTo(target / (200 * scale));
    expect(fit?.stretch[1]).toBeCloseTo(target / (190 * scale));
  });

  it("centres short closing lines instead of stretching them", () => {
    const fit = fitMushafLines({ widths: [200, 80], columnWidth: 400, lineHeightRatio: RATIO });
    expect(fit?.stretch[1]).toBeNull();
  });

  it("centres lines the layout marks as centred", () => {
    const fit = fitMushafLines({
      widths: [200, 199],
      columnWidth: 400,
      lineHeightRatio: RATIO,
      centered: [false, true],
    });
    expect(fit?.stretch).toEqual([expect.any(Number), null]);
  });

  it("caps the stretch so a sparse line is never pulled apart", () => {
    const fit = fitMushafLines({
      widths: [200, 165],
      columnWidth: 400,
      lineHeightRatio: RATIO,
      maxStretch: 1.1,
    });
    expect(fit?.stretch[1]).toBe(1.1);
  });

  it("skips banner and basmala slots", () => {
    const fit = fitMushafLines({
      widths: [undefined, 200, undefined],
      columnWidth: 400,
      lineHeightRatio: RATIO,
    });
    expect(fit?.stretch).toEqual([null, expect.any(Number), null]);
  });

  it("waits for a column width and at least one measured line", () => {
    expect(fitMushafLines({ widths: [200], columnWidth: 0, lineHeightRatio: RATIO })).toBeNull();
    expect(
      fitMushafLines({ widths: [undefined], columnWidth: 400, lineHeightRatio: RATIO }),
    ).toBeNull();
  });

  it("keeps the type legible on a tiny column and sane on a huge one", () => {
    expect(
      fitMushafLines({ widths: [2000], columnWidth: 100, lineHeightRatio: RATIO })?.fontSize,
    ).toBe(10);
    expect(
      fitMushafLines({ widths: [10], columnWidth: 4000, lineHeightRatio: RATIO })?.fontSize,
    ).toBe(64);
  });
});
