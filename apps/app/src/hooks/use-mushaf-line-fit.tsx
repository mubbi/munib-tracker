import { type ReactNode, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, StyleSheet, Text, View } from "react-native";

import { fitMushafLines, MUSHAF_MEASURE_SIZE, type MushafLineFit } from "@/lib/mushaf-line-fit";

/** Measured line widths per page + face — a page turned back to never measures twice. */
const measuredWidths = new Map<string, ReadonlyArray<number | undefined>>();
/** Bound so a long reading session doesn't keep every page it ever measured. */
const MEASURE_CACHE_MAX = 64;

function rememberWidths(key: string, widths: ReadonlyArray<number | undefined>): void {
  measuredWidths.delete(key);
  measuredWidths.set(key, widths);
  if (measuredWidths.size > MEASURE_CACHE_MAX) {
    const oldest = measuredWidths.keys().next().value;
    if (oldest != null) measuredWidths.delete(oldest);
  }
}

type UseMushafLineFitOptions = {
  /** Page + typeface (+ layout): widths are reused only for the same key. */
  cacheKey: string;
  /** Each line's text to measure, or `null` for a banner / basmala slot. */
  lines: ReadonlyArray<string | null>;
  fontFamily: string;
  /** Measure only once the face is registered (a fallback face measures wrong). */
  enabled: boolean;
  lineHeightRatio: number;
  centered?: ReadonlyArray<boolean>;
  maxStretch?: number;
};

type UseMushafLineFit = {
  /** `null` until the column and every line are measured — render the fallback size meanwhile. */
  fit: MushafLineFit | null;
  /** Attach to the view whose width is the page column. */
  onColumnLayout: (event: LayoutChangeEvent) => void;
  /** Hidden, clipped measuring pass; render it inside the column while `fit` is pending. */
  measureLayer: ReactNode;
};

/**
 * Measures a mushaf page's lines at a reference size (one hidden pass, cached per
 * page) and fits them to the column with {@link fitMushafLines}.
 */
export function useMushafLineFit({
  cacheKey,
  lines,
  fontFamily,
  enabled,
  lineHeightRatio,
  centered,
  maxStretch,
}: UseMushafLineFitOptions): UseMushafLineFit {
  const [columnWidth, setColumnWidth] = useState(0);
  const [measured, setMeasured] = useState(() => ({
    key: cacheKey,
    widths: measuredWidths.get(cacheKey) ?? null,
  }));
  if (measured.key !== cacheKey) {
    setMeasured({ key: cacheKey, widths: measuredWidths.get(cacheKey) ?? null });
  }
  const pending = useRef<{ key: string; widths: Array<number | undefined> }>({
    key: cacheKey,
    widths: [],
  });

  const widths = measured.key === cacheKey ? measured.widths : null;
  const fit = useMemo(
    () =>
      widths
        ? fitMushafLines({ widths, columnWidth, lineHeightRatio, centered, maxStretch })
        : null,
    [centered, columnWidth, lineHeightRatio, maxStretch, widths],
  );

  const onColumnLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width);
    setColumnWidth((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
  };

  const textCount = lines.filter((line) => line != null).length;
  const onLineMeasured = (index: number, width: number) => {
    if (pending.current.key !== cacheKey) pending.current = { key: cacheKey, widths: [] };
    const slot = pending.current.widths;
    slot[index] = width;
    const done = lines.every((line, i) => line == null || slot[i] != null);
    if (!done || textCount === 0) return;
    const complete = lines.map((line, i) => (line == null ? undefined : slot[i]));
    rememberWidths(cacheKey, complete);
    setMeasured({ key: cacheKey, widths: complete });
  };

  const measureLayer =
    enabled && columnWidth > 0 && !widths && textCount > 0 ? (
      <View
        style={styles.clip}
        pointerEvents="none"
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={styles.track}>
          {lines.map((line, index) =>
            line == null ? null : (
              <Text
                // biome-ignore lint/suspicious/noArrayIndexKey: one measure per line slot, fixed order.
                key={index}
                onLayout={(event) => onLineMeasured(index, event.nativeEvent.layout.width)}
                style={[
                  styles.measure,
                  {
                    fontFamily,
                    fontSize: MUSHAF_MEASURE_SIZE,
                    lineHeight: MUSHAF_MEASURE_SIZE * 2,
                  },
                ]}
              >
                {line}
              </Text>
            ),
          )}
        </View>
      </View>
    ) : null;

  return { fit, onColumnLayout, measureLayer };
}

const styles = StyleSheet.create({
  // Zero-size clip: the wide measuring track never widens the page or scrolls it.
  clip: { position: "absolute", top: 0, start: 0, width: 0, height: 0, overflow: "hidden" },
  track: { width: 10_000, alignItems: "flex-start", opacity: 0 },
  measure: { fontWeight: "400", writingDirection: "rtl" },
});
