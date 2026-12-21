import type { Ayah, MushafLine, MushafPageLayout } from "@munib-tracker/shared/types";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";

import { BISMILLAH } from "@/components/quran/basmala";
import { type RecitedWordRef, useMushafAnnotations } from "@/components/quran/mushaf-annotations";
import { MushafFontError, MushafFontLoading } from "@/components/quran/mushaf-font-loading";
import { MushafPageFrame } from "@/components/quran/mushaf-page-frame";
import {
  noteHintHandlers,
  noteUnderlineStyle,
  TvNoteFocusPreview,
  webHintProps,
} from "@/components/quran/note-hints";
import { SurahBanner } from "@/components/quran/surah-banner";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Spacing } from "@/constants/theme";
import { useFinePointerHover } from "@/hooks/use-fine-pointer-hover";
import { useGlyphPageFont } from "@/hooks/use-glyph-page-font";
import { useMushafLineFit } from "@/hooks/use-mushaf-line-fit";
import { useQcfPageFont } from "@/hooks/use-qcf-page-font";
import { useRecitedAyahKey, useRecitedWordIndex } from "@/hooks/use-recitation-follow";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import type { GlyphPackScript } from "@/lib/indopak/glyph-page-fonts";
import { isTV } from "@/lib/platform/is-tv";
import { getSurahByNumber, parseVerseRange } from "@/lib/quran";
import {
  bundledWordCounts,
  mapPageWords,
  type PageWordMap,
  type PageWordToken,
} from "@/lib/quran-notes/mushaf-word-spans";
import { DEFAULT_ARABIC_SIZE } from "@/lib/reading-typography";
import { parseAyahKey } from "@/lib/recitation-follow";

type MushafLineRendererProps = {
  layout: MushafPageLayout;
  page: number;
  /** Reading Arabic size; scales the glyph lines so the A−/A+ control affects this layout too. */
  arabicSize?: number;
  highlightAyah?: { surah: number; ayah: number };
  onAyahPress?: (surah: number, ayah: number) => void;
  /**
   * TV: request D-pad focus on mount — the line holding this ayah, or the first
   * text line when `"first"` / not on the page.
   */
  tvFocusTarget?: { surah: number; ayah: number } | "first";
  /** TV: lets the reader know focus is inside the page body (D-pad Left/Right turns pages). */
  onItemFocus?: () => void;
  onItemBlur?: () => void;
  /**
   * Draw a text line's glyphs yourself (Qur'an practice colours, hides and
   * reveals single words). Return null to fall back to the plain glyph run.
   */
  renderLineGlyphs?: (lineIndex: number, glyphs: string) => ReactNode | null;
  /**
   * NF-3.21: draw the user's highlights (word spans, or an ayah/line tint on
   * pages that don't map word-exactly). Off for practice, which owns the glyphs.
   */
  showAnnotations?: boolean;
  /**
   * The page's ayahs in Unicode Arabic (G-01). QCF page glyphs are private-use
   * code points a screen reader cannot read, so each line's label carries the
   * Unicode text of the ayahs that start on it (each ayah is read once).
   */
  ayahs?: Ayah[];
  /**
   * Another Madinah print from the script pack (D80): its page fonts draw the
   * glyphs instead of the bundled V2 ones.
   */
  glyphScript?: GlyphPackScript;
  /** The page's word map when it isn't a bundled V2 page (pack prints map by word id). */
  wordMap?: PageWordMap;
};

/** Line index → Unicode Arabic of the ayahs whose first glyph line it is. */
function readableTextByLine(lines: MushafLine[], ayahs: Ayah[] | undefined): Map<number, string[]> {
  const out = new Map<number, string[]>();
  if (!ayahs?.length) return out;
  const arabicByRef = new Map(ayahs.map((a) => [`${a.surah}:${a.ayah}`, a.arabic]));
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    if (line.type !== "text") return;
    for (const ref of parseVerseRange(line.verseRange)) {
      const key = `${ref.surah}:${ref.ayah}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const arabic = arabicByRef.get(key);
      if (!arabic) continue;
      const list = out.get(index) ?? [];
      list.push(arabic);
      out.set(index, list);
    }
  });
  return out;
}

/**
 * Fallback glyph metrics (before the page is measured, or where layout events never
 * fire). Once measured, {@link useMushafLineFit} sizes the page to the column.
 * The line-height is a tight glyph box (just enough for harakat/waqf marks) — the
 * airy inter-line spacing of a real leaf comes from the equal line slots.
 */
const BASE_MUSHAF_SIZE = 22;
const BASE_MUSHAF_LINE_HEIGHT = 38;
const MUSHAF_LINE_HEIGHT_RATIO = BASE_MUSHAF_LINE_HEIGHT / BASE_MUSHAF_SIZE;
const BASE_BASMALA_SIZE = 20;
/** The basmala run is set a touch smaller than the text lines, as in print. */
const BASMALA_SIZE_RATIO = BASE_BASMALA_SIZE / BASE_MUSHAF_SIZE;
const BASMALA_LINE_HEIGHT_RATIO = 1.6;

/**
 * Lines on a Madani page. Every page except the two opening ones fills this grid
 * (surah banners and basmalas take a line each), so each line gets an equal slot
 * and every leaf has the same rhythm. The opening pages are a centered block.
 */
const MADANI_LINES_PER_PAGE = 15;
/** QCF V2 lines are pre-justified per page; full lines differ by a few percent at most. */
const GLYPH_MAX_STRETCH = 1.08;

/** QCF V2 page fonts ship a single regular master; medium weight triggers web fallback. */
const MUSHAF_GLYPH_STYLE = {
  fontWeight: "400" as const,
  writingDirection: "rtl" as const,
};

function mushafLineKey(page: number, line: MushafLine): string {
  switch (line.type) {
    case "surah_name":
      return `${page}:surah:${line.surah}:${line.text}`;
    case "basmala":
      return `${page}:basmala:${line.glyphs}`;
    case "text":
      return `${page}:text:${line.verseRange ?? "x"}:${line.alignment}:${line.glyphs}`;
  }
}

function lineHighlightsAyah(
  refs: Array<{ surah: number; ayah: number }>,
  highlightAyah?: { surah: number; ayah: number },
): boolean {
  if (!highlightAyah) return false;
  return refs.some((ref) => ref.surah === highlightAyah.surah && ref.ayah === highlightAyah.ayah);
}

/**
 * A glyph line with the recited word's token on a chip: the tokens before and
 * after it stay one plain run each (tokens are single-space separated, as the
 * word map splits them). Null when the word isn't on this line.
 */
function recitedLineGlyphs(
  lineTokens: PageWordToken[] | null,
  recited: RecitedWordRef | null,
  color: string,
): ReactNode | null {
  if (!lineTokens || !recited) return null;
  const at = lineTokens.findIndex(
    (token) =>
      token.surah === recited.surah && token.ayah === recited.ayah && token.word === recited.word,
  );
  if (at < 0) return null;
  const before = lineTokens
    .slice(0, at)
    .map((token) => token.text)
    .join(" ");
  const after = lineTokens
    .slice(at + 1)
    .map((token) => token.text)
    .join(" ");
  return (
    <>
      {before ? `${before} ` : null}
      <Text testID="recited-word" style={{ backgroundColor: color }}>
        {lineTokens[at]?.text}
      </Text>
      {after ? ` ${after}` : null}
    </>
  );
}

/**
 * Level B — the 15-line Madani mushaf rendered with the QPC V2 per-page glyph
 * font. Lines are vertically justified to fill the illuminated leaf so the page
 * reads like a printed mushaf, each glyph line spanning the column width.
 */
export function MushafLineRenderer({
  layout,
  page,
  arabicSize,
  highlightAyah,
  onAyahPress,
  tvFocusTarget,
  onItemFocus,
  onItemBlur,
  renderLineGlyphs,
  showAnnotations = false,
  ayahs,
  glyphScript,
  wordMap: wordMapOverride,
}: MushafLineRendererProps) {
  const { t } = useTranslation();
  const readableByLine = useMemo(
    () => readableTextByLine(layout.lines, ayahs),
    [ayahs, layout.lines],
  );
  const { colors, tokens } = useThemeTokens();

  const hasGlyphLines = layout.lines.some(
    (line) => line.type === "basmala" || line.type === "text",
  );
  const hasBasmala = layout.lines.some((line) => line.type === "basmala");
  // One of the two loads: the bundled V2 page fonts, or a pack print's (never both).
  const v2Font = useQcfPageFont(page, hasBasmala, glyphScript == null);
  const packFont = useGlyphPageFont(glyphScript ?? null, page, hasBasmala);
  const { ready, failed, retry, fontFamily, basmalaFontFamily } = glyphScript ? packFont : v2Font;
  const fullPage = layout.lines.length >= MADANI_LINES_PER_PAGE;
  const measureLines = useMemo(
    () => layout.lines.map((line) => (line.type === "text" ? line.glyphs : null)),
    [layout.lines],
  );
  const centeredLines = useMemo(
    () => layout.lines.map((line) => line.type === "text" && line.alignment === "centered"),
    [layout.lines],
  );
  const { fit, onColumnLayout, measureLayer } = useMushafLineFit({
    cacheKey: `madani:${page}:${fontFamily}`,
    lines: measureLines,
    fontFamily,
    enabled: ready,
    lineHeightRatio: MUSHAF_LINE_HEIGHT_RATIO,
    centered: centeredLines,
    maxStretch: GLYPH_MAX_STRETCH,
  });

  // Fitted to the column once measured; until then the reading size (A−/A+) scales a fallback.
  const scale = (arabicSize ?? DEFAULT_ARABIC_SIZE) / DEFAULT_ARABIC_SIZE;
  const textSize = fit?.fontSize ?? Math.round(BASE_MUSHAF_SIZE * scale);
  const mushafTextStyle = {
    fontSize: textSize,
    lineHeight: fit?.lineHeight ?? Math.round(BASE_MUSHAF_LINE_HEIGHT * scale),
    color: colors.foreground,
  };
  const basmalaSize = Math.round(textSize * BASMALA_SIZE_RATIO);
  const basmalaStyle = {
    fontSize: basmalaSize,
    lineHeight: Math.round(basmalaSize * BASMALA_LINE_HEIGHT_RATIO),
    color: colors.foreground,
  };
  const slotStyle = fullPage ? styles.slot : null;
  const annotations = useMushafAnnotations(
    page,
    layout,
    showAnnotations && !renderLineGlyphs,
    wordMapOverride,
  );
  // Recitation follow-along: the word being recited, when its ayah is on this
  // page and the page maps glyph tokens to words exactly (else the line band only).
  const recitedRef = parseAyahKey(useRecitedAyahKey());
  const recitedOnPage =
    recitedRef != null &&
    !renderLineGlyphs &&
    layout.lines.some(
      (line) =>
        line.type === "text" && lineHighlightsAyah(parseVerseRange(line.verseRange), recitedRef),
    );
  const wordMap = recitedOnPage ? (wordMapOverride ?? mapPageWords(page, layout)) : null;
  const recitedWordIndex = useRecitedWordIndex(
    recitedRef?.surah,
    recitedRef?.ayah,
    recitedRef ? (bundledWordCounts(recitedRef.surah)[recitedRef.ayah] ?? 0) : 0,
    Boolean(wordMap?.wordExact),
  );
  const recited: RecitedWordRef | null =
    recitedRef && recitedWordIndex != null && wordMap?.wordExact
      ? { ...recitedRef, word: recitedWordIndex }
      : null;
  const recitedTokensFor = (lineIndex: number): PageWordToken[] | null => {
    const lineTokens = recited ? wordMap?.lines[lineIndex] : undefined;
    return lineTokens?.some(
      (token) =>
        token.surah === recited?.surah &&
        token.ayah === recited.ayah &&
        token.word === recited.word,
    )
      ? lineTokens
      : null;
  };
  const fineHover = useFinePointerHover();
  // NF-3.21 TV note hint: the focused line's note shows read-only over the page foot.
  const tv = isTV();
  const [tvFocusedLine, setTvFocusedLine] = useState<number | null>(null);
  const tvNote =
    tv && tvFocusedLine != null ? (annotations?.lineNote(tvFocusedLine) ?? null) : null;

  // TV: which text line should take initial D-pad focus (by line index).
  let tvFocusLineIndex = -1;
  if (isTV() && tvFocusTarget) {
    const textLines = layout.lines
      .map((line, index) => ({ line, index }))
      .filter((entry) => entry.line.type === "text");
    const targeted =
      tvFocusTarget === "first"
        ? undefined
        : textLines.find(
            ({ line }) =>
              line.type === "text" &&
              lineHighlightsAyah(parseVerseRange(line.verseRange), tvFocusTarget),
          );
    tvFocusLineIndex = (targeted ?? textLines[0])?.index ?? -1;
  }

  return (
    <MushafPageFrame page={page} fill>
      <View
        testID="mushaf-lines"
        style={[styles.lines, fullPage ? styles.linesFull : styles.linesSparse]}
        onLayout={onColumnLayout}
      >
        {measureLayer}
        {layout.lines.map((line, lineIndex) => {
          const lineKey = mushafLineKey(page, line);
          if (line.type === "surah_name") {
            const meta = getSurahByNumber(line.surah);
            return (
              <View key={lineKey} style={slotStyle}>
                <SurahBanner
                  nameArabic={line.text}
                  nameEnglish={meta?.nameEnglish}
                  revelationPlace={meta?.revelationPlace}
                  ayahCount={meta?.ayahCount}
                />
              </View>
            );
          }
          if (!ready) return null;
          if (line.type === "basmala") {
            return (
              <View key={lineKey} style={slotStyle}>
                <Text
                  // Glyph codes are unreadable; speak the Unicode basmala instead.
                  accessibilityLabel={BISMILLAH}
                  accessibilityLanguage="ar"
                  style={[
                    styles.basmala,
                    basmalaStyle,
                    MUSHAF_GLYPH_STYLE,
                    { fontFamily: basmalaFontFamily },
                  ]}
                >
                  {line.glyphs}
                </Text>
              </View>
            );
          }
          const refs = parseVerseRange(line.verseRange);
          const stretch = fit?.stretch[lineIndex] ?? null;
          const primary = refs[0];
          const highlighted = lineHighlightsAyah(refs, highlightAyah);
          const annotationTint = highlighted ? null : (annotations?.lineTint(lineIndex) ?? null);
          const lineNote = annotations?.lineNote(lineIndex) ?? null;
          const baseLabel = primary
            ? t("quran.ayahRef", { surah: primary.surah, ayah: primary.ayah })
            : t("quran.pageN", { n: page });
          // Fallback pages (no word map): the whole line carries the note hint.
          const lineHint =
            lineNote && annotations?.lineLevelNotes && fineHover
              ? webHintProps(
                  noteHintHandlers(
                    { surah: lineNote.surah, ayah: lineNote.ayah, noteId: lineNote.noteId },
                    true,
                  ),
                )
              : {};
          return (
            <PressableScale
              key={lineKey}
              haptic="light"
              scaleTo={0.997}
              accessibilityRole="button"
              accessibilityLabel={[
                baseLabel,
                ...(readableByLine.get(lineIndex) ?? []),
                lineNote ? t("quranNotes.hasNote") : null,
              ]
                .filter(Boolean)
                .join(", ")}
              accessibilityHint={
                primary && onAyahPress ? t("quran.reader.opensActions") : undefined
              }
              onPress={() => primary && onAyahPress?.(primary.surah, primary.ayah)}
              onFocus={() => {
                onItemFocus?.();
                if (tv) setTvFocusedLine(lineIndex);
              }}
              onBlur={() => {
                onItemBlur?.();
                if (tv) setTvFocusedLine((prev) => (prev === lineIndex ? null : prev));
              }}
              {...(lineIndex === tvFocusLineIndex ? { hasTVPreferredFocus: true } : {})}
              {...lineHint}
              style={[
                styles.textLine,
                slotStyle,
                highlighted ? { backgroundColor: tokens.mushaf.highlight } : null,
                annotationTint ? { backgroundColor: annotationTint } : null,
              ]}
            >
              <Text
                style={[
                  styles.mushafText,
                  mushafTextStyle,
                  MUSHAF_GLYPH_STYLE,
                  { fontFamily },
                  // Every line is centered in its slot; a measured full line is then
                  // stretched about its center until both ends sit on the margins.
                  styles.centeredText,
                  stretch != null && stretch !== 1 ? { transform: [{ scaleX: stretch }] } : null,
                  lineNote && annotations?.lineLevelNotes
                    ? noteUnderlineStyle(lineNote.underline)
                    : null,
                ]}
              >
                {renderLineGlyphs?.(lineIndex, line.glyphs) ??
                  annotations?.renderLineGlyphs(lineIndex, recited) ??
                  recitedLineGlyphs(
                    recitedTokensFor(lineIndex),
                    recited,
                    tokens.mushaf.recitedWord,
                  ) ??
                  line.glyphs}
              </Text>
            </PressableScale>
          );
        })}
        {!ready && hasGlyphLines ? (
          failed ? (
            <MushafFontError onRetry={retry} />
          ) : (
            <MushafFontLoading />
          )
        ) : null}
        {tvNote ? (
          // Overlay, not an inserted row: the 15-line leaf keeps its layout.
          <View style={[styles.tvNoteOverlay, { pointerEvents: "none" }]}>
            <TvNoteFocusPreview surah={tvNote.surah} ayah={tvNote.ayah} />
          </View>
        ) : null}
      </View>
    </MushafPageFrame>
  );
}

const styles = StyleSheet.create({
  lines: { flexGrow: 1 },
  tvNoteOverlay: { position: "absolute", start: 0, end: 0, bottom: 0 },
  // Full page → spread lines edge-to-edge; sparse page → center the block.
  linesFull: { justifyContent: "space-between" },
  linesSparse: { justifyContent: "center", gap: Spacing.two },
  // Each printed line takes its content height plus an equal share of the leaf's
  // spare height (default basis: Yoga has no min-content floor, so a zero basis
  // could collapse a line on a content-sized leaf), its content centered vertically.
  slot: { flexGrow: 1, justifyContent: "center" },
  basmala: {
    alignSelf: "stretch",
    textAlign: "center",
    marginVertical: Spacing.one,
  },
  textLine: {
    width: "100%",
    paddingVertical: Spacing.half,
    borderRadius: 4,
  },
  mushafText: {
    width: "100%",
  },
  centeredText: { textAlign: "center" },
});
