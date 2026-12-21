import type { PackLayout, PackLine, PackText } from "@munib-tracker/shared/types";
import { noteAyahKey } from "@munib-tracker/shared/utils";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";

import { MushafFontError, MushafFontLoading } from "@/components/quran/mushaf-font-loading";
import { MushafPageFrame } from "@/components/quran/mushaf-page-frame";
import { SurahBanner } from "@/components/quran/surah-banner";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Spacing } from "@/constants/theme";
import { useMushafLineFit } from "@/hooks/use-mushaf-line-fit";
import { useRecitedAyahKey, useRecitedWordIndex } from "@/hooks/use-recitation-follow";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { INDOPAK_FONT_FAMILY, isUnicodePackScript, PACK_FACE_FAMILY } from "@/lib/indopak/config";
import {
  type AyahRef,
  ayahSpan,
  expandRange,
  indoPakAyahText,
  lineStart,
  lineText,
  lineWords,
} from "@/lib/indopak/layout";
import { packLineTokens } from "@/lib/indopak/pack-words";
import { isTV } from "@/lib/platform/is-tv";
import { getSurahAyahs } from "@/lib/quran";
import { getSurahByNumber } from "@/lib/quran-meta";
import { annotationTint } from "@/lib/quran-notes/annotation-colors";
import { ayahTintColor, resolveAyahAnnotation } from "@/lib/quran-notes/reader-annotations";
import { parseAyahKey } from "@/lib/recitation-follow";
import { useIsRTL } from "@/lib/rtl";
import { useQuranNotesIndex } from "@/stores/quran-notes-store";

type IndoPakPageRendererProps = {
  layout: PackLayout;
  text: PackText;
  page: number;
  /** The Nastaleeq face is registered (glyph lines wait for it). */
  fontReady: boolean;
  /** Every source failed for the face: offer a retry instead of a spinner. */
  fontFailed?: boolean;
  onRetryFont?: () => void;
  highlightAyah?: AyahRef;
  onAyahPress?: (surah: number, ayah: number) => void;
  /** TV: request D-pad focus on the line holding this ayah, or the first line. */
  tvFocusTarget?: AyahRef | "first";
  onItemFocus?: () => void;
  onItemBlur?: () => void;
};

/** Nastaleeq stacks letters diagonally and carries tall waqf marks: a roomy line box. */
const LINE_HEIGHT_RATIO = 2.1;
/** Fallback before the page is measured (and where layout events never fire). */
const FALLBACK_SIZE = 20;
/** Full lines spread their word gaps; the cap keeps a sparse line from gaping. */
const WORD_MAX_STRETCH = 1.6;
/** Minimum gap between words, as a share of the font size (a normal space). */
const WORD_GAP_RATIO = 0.22;

function lineHasAyah(line: PackLine, target?: AyahRef | null): boolean {
  if (!target || line.t !== "a") return false;
  return expandRange(line.r).some((ref) => ref.surah === target.surah && ref.ayah === target.ayah);
}

/**
 * An Indo-Pak printed mushaf page (9 / 13 / 15 / 16 lines): Unicode Indo-Pak text
 * in the print's face, one row of words per printed line. The page is sized to
 * the column from its widest line; full lines spread their word gaps to end flush
 * on both margins, centered lines (and short closing lines) stay centered — so
 * every page of a layout keeps the same grid, like the print. While its audio
 * plays, the recited word gets a chip; noted ayahs take their highlight tint.
 */
export function IndoPakPageRenderer({
  layout,
  text,
  page,
  fontReady,
  fontFailed = false,
  onRetryFont,
  highlightAyah,
  onAyahPress,
  tvFocusTarget,
  onItemFocus,
  onItemBlur,
}: IndoPakPageRendererProps) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const rtl = useIsRTL();
  const tv = isTV();
  const lines = layout.pages[page - 1] ?? [];
  const fullPage = lines.length >= layout.linesPerPage;
  const fontFamily = isUnicodePackScript(layout.script)
    ? PACK_FACE_FAMILY[layout.script]
    : INDOPAK_FONT_FAMILY;
  const lineTokens = useMemo(() => lines.map((line) => packLineTokens(text, line)), [lines, text]);

  // Recitation follow-along: the recited word, by its QUL word position in the ayah.
  const recitedRef = parseAyahKey(useRecitedAyahKey());
  const recitedOnPage = recitedRef != null && lines.some((line) => lineHasAyah(line, recitedRef));
  const recitedSpan =
    recitedOnPage && recitedRef ? ayahSpan(text, recitedRef.surah, recitedRef.ayah) : undefined;
  const recitedWord = useRecitedWordIndex(
    recitedRef?.surah,
    recitedRef?.ayah,
    recitedSpan ? recitedSpan[3] - recitedSpan[2] + 1 : 0,
    recitedSpan != null,
  );

  // Notes: each noted ayah's highlight colour tints its words (whole-ayah tint).
  const notesIndex = useQuranNotesIndex();
  const isDark = tokens.isDark;
  const tintByAyah = useMemo(() => {
    const out = new Map<string, string>();
    if (notesIndex.live.length === 0) return out;
    for (const tokensOnLine of lineTokens) {
      for (const token of tokensOnLine) {
        if (token.surah == null || token.ayah == null) continue;
        const key = noteAyahKey(token.surah, token.ayah);
        if (out.has(key)) continue;
        const notes = notesIndex.byAyah[key];
        if (!notes) continue;
        const arabic = getSurahAyahs(token.surah)[token.ayah - 1]?.arabic ?? "";
        const color = ayahTintColor(resolveAyahAnnotation(notes, token.ayah, arabic));
        if (color) out.set(key, annotationTint(color, isDark));
      }
    }
    return out;
  }, [isDark, lineTokens, notesIndex]);

  // Measured as the rows are drawn: word by word with the same gap.
  const measureLines = useMemo(
    () => lines.map((line) => (line.t === "a" ? lineWords(text, line) : null)),
    [lines, text],
  );
  const centeredLines = useMemo(() => lines.map((line) => line.t === "a" && line.c === 1), [lines]);
  const { fit, onColumnLayout, measureLayer } = useMushafLineFit({
    cacheKey: `${layout.id}:${page}`,
    lines: measureLines,
    fontFamily,
    enabled: fontReady,
    lineHeightRatio: LINE_HEIGHT_RATIO,
    centered: centeredLines,
    maxStretch: WORD_MAX_STRETCH,
    wordGapRatio: WORD_GAP_RATIO,
  });
  const fontSize = fit?.fontSize ?? FALLBACK_SIZE;
  const textStyle = {
    fontFamily,
    fontSize,
    lineHeight: fit?.lineHeight ?? Math.round(FALLBACK_SIZE * LINE_HEIGHT_RATIO),
    color: colors.foreground,
  };
  // The basmala of Al-Fatiha's first ayah, in the same Indo-Pak orthography.
  const basmala = indoPakAyahText(text, 1, 1) ?? "";
  const slotStyle = fullPage ? styles.slot : null;

  let tvFocusIndex = -1;
  if (tv && tvFocusTarget) {
    const textIndexes = lines.flatMap((line, index) => (line.t === "a" ? [index] : []));
    const targeted =
      tvFocusTarget === "first"
        ? undefined
        : textIndexes.find((index) => lineHasAyah(lines[index] as PackLine, tvFocusTarget));
    tvFocusIndex = targeted ?? textIndexes[0] ?? -1;
  }

  return (
    <MushafPageFrame page={page} fill>
      <View
        testID="indopak-lines"
        style={[styles.lines, fullPage ? styles.linesFull : styles.linesSparse]}
        onLayout={onColumnLayout}
      >
        {measureLayer}
        {lines.map((line, index) => {
          const key = `${layout.id}:${page}:${index}`;
          if (line.t === "s") {
            const meta = getSurahByNumber(line.s);
            return (
              <View key={key} style={slotStyle}>
                <SurahBanner
                  nameArabic={meta?.nameArabic ?? ""}
                  nameEnglish={meta?.nameEnglish}
                  revelationPlace={meta?.revelationPlace}
                  ayahCount={meta?.ayahCount}
                />
              </View>
            );
          }
          if (!fontReady) return null;
          if (line.t === "b") {
            return (
              <View key={key} style={slotStyle}>
                <Text accessibilityLanguage="ar" style={[styles.centered, textStyle]}>
                  {basmala}
                </Text>
              </View>
            );
          }
          const start = lineStart(line);
          const highlighted = lineHasAyah(line, highlightAyah);
          const stretch = fit?.stretch[index] ?? null;
          const content = lineText(text, line);
          return (
            <PressableScale
              key={key}
              haptic="light"
              scaleTo={0.997}
              accessibilityRole="button"
              accessibilityLanguage="ar"
              accessibilityLabel={[
                start ? t("quran.ayahRef", { surah: start.surah, ayah: start.ayah }) : null,
                content,
              ]
                .filter(Boolean)
                .join(", ")}
              accessibilityHint={start && onAyahPress ? t("quran.reader.opensActions") : undefined}
              onPress={() => start && onAyahPress?.(start.surah, start.ayah)}
              onFocus={onItemFocus}
              onBlur={onItemBlur}
              {...(index === tvFocusIndex ? { hasTVPreferredFocus: true } : {})}
              style={[
                styles.textLine,
                slotStyle,
                highlighted ? { backgroundColor: tokens.mushaf.highlight } : null,
              ]}
            >
              {/*
                Words run right to left in every UI direction (row flips under RTL).
                A flush line shares the column, gaps widening as needed; other
                lines keep their natural gaps, centered.
              */}
              <View
                style={[
                  styles.wordRow,
                  stretch != null ? styles.wordRowFlush : styles.wordRowCentered,
                  {
                    flexDirection: rtl ? "row" : "row-reverse",
                    columnGap: fontSize * WORD_GAP_RATIO,
                  },
                ]}
              >
                {(lineTokens[index] ?? []).map((token, wordIndex) => {
                  const recited =
                    recitedWord != null &&
                    !token.end &&
                    token.surah === recitedRef?.surah &&
                    token.ayah === recitedRef.ayah &&
                    token.word === recitedWord;
                  const tint =
                    token.surah != null && token.ayah != null
                      ? tintByAyah.get(noteAyahKey(token.surah, token.ayah))
                      : undefined;
                  return (
                    <Text
                      // biome-ignore lint/suspicious/noArrayIndexKey: a word repeats on a line; order is fixed.
                      key={wordIndex}
                      testID={recited ? "recited-word" : undefined}
                      style={[
                        styles.word,
                        textStyle,
                        tint ? { backgroundColor: tint } : null,
                        recited ? { backgroundColor: tokens.mushaf.recitedWord } : null,
                      ]}
                    >
                      {token.text}
                    </Text>
                  );
                })}
              </View>
            </PressableScale>
          );
        })}
        {!fontReady ? (
          fontFailed ? (
            <MushafFontError onRetry={onRetryFont ?? (() => {})} />
          ) : (
            <MushafFontLoading />
          )
        ) : null}
      </View>
    </MushafPageFrame>
  );
}

const styles = StyleSheet.create({
  lines: { flexGrow: 1 },
  linesFull: { justifyContent: "space-between" },
  linesSparse: { justifyContent: "center", gap: Spacing.two },
  // Content height + an equal share of the spare leaf height (see MushafLineRenderer).
  slot: { flexGrow: 1, justifyContent: "center" },
  textLine: { width: "100%", paddingVertical: Spacing.half, borderRadius: 4 },
  // Wraps only before the page is measured (fallback size), never once fitted.
  wordRow: { width: "100%", alignItems: "center", flexWrap: "wrap" },
  wordRowFlush: { justifyContent: "space-between" },
  wordRowCentered: { justifyContent: "center" },
  word: { writingDirection: "rtl" },
  centered: { width: "100%", textAlign: "center", writingDirection: "rtl" },
});
