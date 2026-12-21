import type { PackLayout, PackText } from "@munib-tracker/shared/types";
import { useMemo } from "react";

import { IndoPakPageRenderer } from "@/components/quran/indopak-page-renderer";
import { MushafLineRenderer } from "@/components/quran/mushaf-line-renderer";
import { isUnicodePackScript } from "@/lib/indopak/config";
import { type AyahRef, ayahsOnPage } from "@/lib/indopak/layout";
import { glyphPageLayout, packPageWordMap } from "@/lib/indopak/pack-words";
import { getSurahAyahs } from "@/lib/quran";

type PackPageRendererProps = {
  layout: PackLayout;
  text: PackText;
  page: number;
  /** A Unicode print's face is registered (glyph prints load their page fonts here). */
  fontReady: boolean;
  fontFailed?: boolean;
  onRetryFont?: () => void;
  highlightAyah?: AyahRef;
  onAyahPress?: (surah: number, ayah: number) => void;
  tvFocusTarget?: AyahRef | "first";
};

/**
 * One page of a pack print (D80): Indo-Pak prints as Unicode word rows; the other
 * Madinah prints (QPC V1 / V4) through the Madani renderer with their own page
 * fonts, so recitation follow, notes and practice-free reading behave the same.
 */
export function PackPageRenderer(props: PackPageRendererProps) {
  const { layout, text, page } = props;
  const glyphScript = isUnicodePackScript(layout.script) ? null : layout.script;
  const glyphPage = useMemo(
    () => (glyphScript ? glyphPageLayout(layout, text, page) : null),
    [glyphScript, layout, page, text],
  );
  const wordMap = useMemo(
    () => (glyphScript ? packPageWordMap(layout, text, page) : undefined),
    [glyphScript, layout, page, text],
  );
  // QPC glyphs are private-use code points: screen readers get the Uthmani text.
  const readableAyahs = useMemo(
    () =>
      glyphScript
        ? ayahsOnPage(layout, page).flatMap(
            (ref) => getSurahAyahs(ref.surah).find((a) => a.ayah === ref.ayah) ?? [],
          )
        : undefined,
    [glyphScript, layout, page],
  );

  if (!glyphScript || !glyphPage) return <IndoPakPageRenderer {...props} />;
  return (
    <MushafLineRenderer
      layout={glyphPage}
      page={page}
      glyphScript={glyphScript}
      wordMap={wordMap}
      ayahs={readableAyahs}
      showAnnotations
      highlightAyah={props.highlightAyah}
      onAyahPress={props.onAyahPress}
      tvFocusTarget={props.tvFocusTarget}
    />
  );
}
