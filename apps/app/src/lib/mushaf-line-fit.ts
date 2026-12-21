/**
 * Fit a printed mushaf page to the reader's column (Madani QCF glyph lines and
 * Indo-Pak Unicode lines alike): one font size for the whole page, chosen so its
 * widest line spans the column, and a per-line stretch so every full line ends
 * flush on both edges — the same leaf on every page, whatever the screen width.
 *
 * Widths are measured once at {@link MUSHAF_MEASURE_SIZE}; text width scales
 * linearly with font size, so the fit is plain arithmetic.
 */

/** Font size the hidden measuring pass lays each line out at. */
export const MUSHAF_MEASURE_SIZE = 20;

/** Leave a hair of the column free so rounding never wraps the widest line. */
const COLUMN_SAFETY = 0.985;
const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 64;

export type MushafLineFitInput = {
  /** Natural width of each line at {@link MUSHAF_MEASURE_SIZE}; `undefined` for non-text lines. */
  widths: ReadonlyArray<number | undefined>;
  /** Inner width of the page column. */
  columnWidth: number;
  /** Line height as a multiple of the font size (room for harakat and waqf marks). */
  lineHeightRatio: number;
  /**
   * Lines the layout itself sets as a centered block (the two opening Madani pages,
   * Indo-Pak `is_centered` lines). They keep their natural width.
   */
  centered?: ReadonlyArray<boolean>;
  /**
   * A line shorter than this share of the column is a short closing line and is
   * centered rather than stretched (e.g. the last line of a surah).
   */
  shortLineRatio?: number;
  /** The most a full line may be stretched (glyph lines: barely visible; Unicode: word gaps). */
  maxStretch?: number;
};

export type MushafLineFit = {
  fontSize: number;
  lineHeight: number;
  /** Per line: the horizontal stretch that makes it flush, or `null` to center it. */
  stretch: ReadonlyArray<number | null>;
};

export function fitMushafLines({
  widths,
  columnWidth,
  lineHeightRatio,
  centered,
  shortLineRatio = 0.8,
  maxStretch = 1.12,
}: MushafLineFitInput): MushafLineFit | null {
  const measured = widths.filter((width): width is number => width != null && width > 0);
  if (columnWidth <= 0 || measured.length === 0) return null;
  const widest = Math.max(...measured);
  const target = columnWidth * COLUMN_SAFETY;
  const fontSize = clamp(
    Math.floor((MUSHAF_MEASURE_SIZE * target) / widest),
    MIN_FONT_SIZE,
    MAX_FONT_SIZE,
  );
  const scale = fontSize / MUSHAF_MEASURE_SIZE;
  const stretch = widths.map((width, index) => {
    if (width == null || width <= 0 || centered?.[index]) return null;
    const natural = width * scale;
    if (natural < target * shortLineRatio) return null;
    return Math.min(maxStretch, Math.max(1, target / natural));
  });
  return { fontSize, lineHeight: Math.round(fontSize * lineHeightRatio), stretch };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
