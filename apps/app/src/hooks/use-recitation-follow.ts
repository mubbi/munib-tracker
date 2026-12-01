import { useEffect } from "react";

import { activeWordIndexAt } from "@/lib/quran-word-timing";
import {
  ensureRecitationSegments,
  parseAyahKey,
  recitationFollowStore,
  segmentsFor,
} from "@/lib/recitation-follow";
import { useStore } from "@/stores/create-store";

/**
 * Readers of the recitation follow-along store (`lib/recitation-follow.ts`).
 * Each selects only its own ayah, so a screen full of ayahs re-renders just the
 * one being recited — and that one once per word, not once per frame.
 */

/** `surah:ayah` of the Qur'an ayah in the player (playing or paused), else null. */
export function useRecitedAyahKey(): string | null {
  return useStore(recitationFollowStore, (s) => s.ayahKey);
}

/** This ayah is the one in the player (playing or paused mid-ayah). */
export function useIsRecitedAyah(
  surah: number | null | undefined,
  ayah: number | null | undefined,
) {
  const key = surah != null && ayah != null ? `${surah}:${ayah}` : null;
  return useStore(recitationFollowStore, (s) => key != null && s.ayahKey === key);
}

/** The ayah of `surah` in `[ayahFrom, ayahTo]` that is in the player, else null. */
export function useRecitedAyahInRange(
  surah: number | null | undefined,
  ayahFrom: number | null | undefined,
  ayahTo?: number | null,
): number | null {
  return useStore(recitationFollowStore, (s) => {
    const ref = parseAyahKey(s.ayahKey);
    if (!ref || surah == null || ayahFrom == null || ref.surah !== surah) return null;
    const last = Math.max(ayahFrom, ayahTo ?? ayahFrom);
    return ref.ayah >= ayahFrom && ref.ayah <= last ? ref.ayah : null;
  });
}

/**
 * Index of the word being recited in this ayah (`splitAyahWords` order), or
 * null when another ayah — or nothing — is in the player. Uses the reciter's
 * Quran.com word timings once loaded, else an even split of the track; holds
 * the word while paused so the reader keeps their place.
 */
export function useRecitedWordIndex(
  surah: number | null | undefined,
  ayah: number | null | undefined,
  wordCount: number,
  enabled = true,
): number | null {
  const key = enabled && surah != null && ayah != null ? `${surah}:${ayah}` : null;
  const reciterDir = useStore(recitationFollowStore, (s) =>
    key != null && s.ayahKey === key ? s.reciterDir : null,
  );
  const mine = useStore(recitationFollowStore, (s) => key != null && s.ayahKey === key);

  useEffect(() => {
    if (!mine || surah == null || ayah == null) return;
    if (reciterDir) ensureRecitationSegments(reciterDir, surah, ayah);
    // Ask the driver to tick the clock only while a word-level reader is on screen.
    recitationFollowStore.setState((prev) => ({ wordDemand: prev.wordDemand + 1 }));
    return () => {
      recitationFollowStore.setState((prev) => ({ wordDemand: Math.max(0, prev.wordDemand - 1) }));
    };
  }, [ayah, mine, reciterDir, surah]);

  return useStore(recitationFollowStore, (s) => {
    if (key == null || s.ayahKey !== key || surah == null || ayah == null) return null;
    // Not started yet (or speaking the translation): the ayah band alone.
    if (!s.reciting && s.position <= 0) return null;
    return activeWordIndexAt(s.position, segmentsFor(s, surah, ayah), {
      wordCount,
      durationSec: s.duration,
    });
  });
}
