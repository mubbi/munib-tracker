import type { ReactNode } from "react";
import { StyleSheet, Text } from "react-native";

import { Radius } from "@/constants/theme";
import { useRecitedWordIndex } from "@/hooks/use-recitation-follow";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { ayahWordRanges, splitAtWord } from "@/lib/recitation-follow";

/**
 * Inline runs of `text` with word `index` on a highlight chip — render inside
 * the ayah's own `<Text>`, so the chip is laid out by the text engine with the
 * glyphs (RTL, justification, any size). Only the word's own characters become
 * a nested run; the cuts sit next to spaces, so letters stay joined.
 */
export function RecitedWordRuns({
  text,
  index,
  color,
  suffix,
}: {
  text: string;
  index: number | null | undefined;
  /** Chip colour (default: the recitation word token). */
  color?: string;
  /** Drawn after the text in the same run (e.g. the end-of-ayah marker). */
  suffix?: ReactNode;
}) {
  const { tokens } = useThemeTokens();
  const parts = splitAtWord(text, index);
  // A string suffix joins the run's last string, so an idle ayah stays one
  // plain string (iOS TextKit: see `ayahTextWithMarker` in the page renderer).
  const stringSuffix = typeof suffix === "string";
  if (!parts) {
    if (stringSuffix) return `${text}${suffix}`;
    return (
      <>
        {text}
        {suffix}
      </>
    );
  }
  const [before, word, after] = parts;
  return (
    <>
      {before}
      <Text
        testID="recited-word"
        style={[styles.word, { backgroundColor: color ?? tokens.recitation.word }]}
      >
        {word}
      </Text>
      {stringSuffix ? `${after}${suffix}` : after}
      {stringSuffix ? null : suffix}
    </>
  );
}

/**
 * {@link RecitedWordRuns} that follows the shared player by itself: the word
 * being recited in `surah:ayah`, else the plain text. Only the ayah in the
 * player re-renders as the recitation moves.
 */
export function RecitedAyahWords({
  surah,
  ayah,
  text,
  color,
  suffix,
}: {
  surah: number;
  ayah: number;
  text: string;
  color?: string;
  suffix?: ReactNode;
}) {
  const index = useRecitedWordIndex(surah, ayah, ayahWordRanges(text).length);
  return <RecitedWordRuns text={text} index={index} color={color} suffix={suffix} />;
}

const styles = StyleSheet.create({
  // Nested runs ignore padding on native; the radius rounds the chip on web.
  word: { borderRadius: Radius.xs },
});
