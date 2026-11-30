import type { AudioPlayer } from "expo-audio";
import { type RefObject, useEffect } from "react";
import { Platform } from "react-native";

import { isTV } from "@/lib/platform/is-tv";
import { isTtsPlaybackTrack } from "@/lib/tts-audio-tracks";
import type { AudioTrack } from "@/providers/audio-player-types";

import { refreshLockScreenTimeline } from "./lock-screen-sync";

/** Wait for a burst of duration estimates (prefetch batches) before re-sending. */
export const LOCK_SCREEN_TIMELINE_REFRESH_MS = 2000;

/**
 * Lock-screen side of a multi-track queue (a surah read ayah by ayah):
 *
 * - The lock screen shows the whole queue's time (see `buildLockScreenMetadata`),
 *   so its seek bar and ± skip buttons target a queue-wide position. Patched
 *   expo-audio hands that to JS as `lockScreenSeekRequest`, and we route it
 *   through `seekToQueuePosition` — the same path as the in-app scrubber, so a
 *   skip can cross into the next or previous ayah.
 * - Duration estimates keep arriving after a track starts; re-send the timeline
 *   (debounced) so the lock-screen total converges on the in-app one.
 */
export function useLockScreenQueue({
  playerA,
  playerB,
  queue,
  index,
  trackDurations,
  isTransitioning,
  queueRef,
  getActive,
  seekToQueuePosition,
}: {
  playerA: AudioPlayer;
  playerB: AudioPlayer;
  queue: AudioTrack[];
  index: number;
  trackDurations: Record<string, number>;
  isTransitioning: boolean;
  queueRef: RefObject<AudioTrack[]>;
  getActive: () => AudioPlayer;
  seekToQueuePosition: (seconds: number) => void;
}) {
  const nativeLockScreen = Platform.OS !== "web" && !isTV();

  useEffect(() => {
    if (!nativeLockScreen) return;
    const onSeekRequest = (event: { position: number }) => {
      if (queueRef.current.length <= 1) return;
      const position = Number(event?.position);
      if (!Number.isFinite(position)) return;
      seekToQueuePosition(Math.max(0, position));
    };
    const subA = playerA.addListener("lockScreenSeekRequest", onSeekRequest);
    const subB = playerB.addListener("lockScreenSeekRequest", onSeekRequest);
    return () => {
      subA.remove();
      subB.remove();
    };
  }, [nativeLockScreen, playerA, playerB, queueRef, seekToQueuePosition]);

  const track = queue[index];
  const refreshable =
    nativeLockScreen && queue.length > 1 && !isTransitioning && !isTtsPlaybackTrack(track);

  useEffect(() => {
    if (!refreshable || !track) return;
    const timer = setTimeout(() => {
      try {
        refreshLockScreenTimeline(getActive(), track, index, queue, trackDurations);
      } catch {
        // Non-fatal: the next track start re-sends the timeline.
      }
    }, LOCK_SCREEN_TIMELINE_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [refreshable, track, index, queue, trackDurations, getActive]);
}
