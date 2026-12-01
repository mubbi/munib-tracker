import { useContext, useEffect } from "react";

import { isQuranAyahTrack } from "@/lib/audio-player-queue";
import { reciterDirFromAyahUri } from "@/lib/quran-audio";
import { quantizePosition, recitationFollowStore } from "@/lib/recitation-follow";
import { AudioContext, SSR_AUDIO_CONTEXT } from "@/providers/audio-player-context";
import { useStore } from "@/stores/create-store";

/**
 * Publishes the shared player's Qur'an recitation to the follow-along store:
 * which ayah is in the player, and — while a word-level reader is mounted and
 * the ayah is sounding — its clock on `requestAnimationFrame`, quantised so the
 * store changes ~20 times a second at most. Headless; mounted once inside the
 * audio provider.
 */
export function RecitationFollowDriver() {
  const audio = useContext(AudioContext) ?? SSR_AUDIO_CONTEXT;
  const track = audio.current;
  const ayahKey = track && !audio.isQueueFinished && isQuranAyahTrack(track) ? track.id : null;
  const reciterDir = ayahKey ? reciterDirFromAyahUri(track?.uri) : null;
  const speaking = audio.isSpeakingTranslation;
  const reciting = ayahKey != null && audio.isPlaying && !speaking;
  const duration =
    ayahKey == null
      ? 0
      : audio.duration > 0
        ? audio.duration
        : (audio.trackDurations[ayahKey] ?? 0);
  const readPlaybackSeconds = audio.readPlaybackSeconds;
  const demand = useStore(recitationFollowStore, (s) => s.wordDemand > 0);

  useEffect(() => {
    recitationFollowStore.setState({ ayahKey, reciterDir, reciting, duration });
  }, [ayahKey, duration, reciterDir, reciting]);

  useEffect(() => {
    // Nothing reciting, or the translation is being spoken after the ayah: no word.
    if (ayahKey == null || speaking) {
      recitationFollowStore.setState({ position: 0 });
      return;
    }
    const sample = () =>
      recitationFollowStore.setState({ position: quantizePosition(readPlaybackSeconds()) });
    // Once on every change (new ayah, pause, resume) so a paused ayah keeps its word.
    sample();
    if (!reciting || !demand) return;
    let cancelled = false;
    let raf = 0;
    const tick = () => {
      if (cancelled) return;
      sample();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [ayahKey, demand, readPlaybackSeconds, reciting, speaking]);

  return null;
}
