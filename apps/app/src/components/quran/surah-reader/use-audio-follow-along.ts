import type { QuranWord } from "@munib-tracker/shared/types";
import { useEffect, useRef } from "react";
import type { AyahFocusTracker } from "@/components/quran/surah-reader/ayah-focus-tracker";
import { useRecitedWordIndex } from "@/hooks/use-recitation-follow";

/**
 * Recitation follow-along for the ayah list: the TV focus tracker (which ayah
 * played before the current track) and, in word-by-word view, the word being
 * recited — read from the shared follow-along store (`lib/recitation-follow.ts`),
 * which uses the reciter's per-word timings when it has them, else a
 * proportional split of the track duration.
 */
export function useAudioFollowAlong({
  surahNumber,
  playingAyahNumber,
  showWordByWord,
  wordByWordByAyah,
}: {
  surahNumber: number;
  /** Ayah of this surah currently in the player, or `null`. */
  playingAyahNumber: number | null;
  showWordByWord: boolean;
  wordByWordByAyah: Record<string, QuranWord[]>;
}) {
  const ayahFocusRef = useRef<AyahFocusTracker>({ focused: null, prevPlaying: null });
  // Runs after the render that activated the new ayah, so cards compare the
  // focused ayah against the *previous* track when deciding to follow along.
  useEffect(() => {
    ayahFocusRef.current.prevPlaying = playingAyahNumber;
  }, [playingAyahNumber]);

  const wordCount =
    playingAyahNumber == null ? 0 : (wordByWordByAyah[String(playingAyahNumber)]?.length ?? 0);
  const activeWordIndex = useRecitedWordIndex(
    surahNumber,
    playingAyahNumber,
    wordCount,
    showWordByWord && playingAyahNumber != null,
  );

  return { ayahFocusRef, activeWordIndex };
}
