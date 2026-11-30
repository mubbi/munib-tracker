import type { AudioPlayer } from "expo-audio";

import {
  activateLockScreenControls,
  ensureAndroidMediaNotificationPermission,
  updateLockScreenControls,
} from "@/lib/audio-lock-screen";
import {
  type LockScreenQueueContext,
  lockScreenQueueTimeline,
} from "@/lib/audio-lock-screen-timeline";
import { queueDuration, queueStartBoundary } from "@/lib/audio-queue-timing";
import type { AudioTrack } from "@/providers/audio-player-types";

/**
 * Smallest change (seconds) in the queue timeline worth re-sending to the lock
 * screen. Duration estimates trickle in while a surah plays; re-sending for
 * sub-second drift would just churn the native media session.
 */
export const LOCK_SCREEN_TIMELINE_EPSILON_SECONDS = 1;

type PushedTimeline = { trackId: string; start: number; total: number } | null;

/** Last timeline sent to each player's lock-screen session. */
const pushedTimelines = new WeakMap<AudioPlayer, PushedTimeline>();

/** Queue context the lock screen shows for `trackIndex` (positioned at the track's start). */
export function lockScreenQueueContext(
  tracks: AudioTrack[],
  trackIndex: number,
  durations: Record<string, number>,
): LockScreenQueueContext {
  return {
    queueIndex: trackIndex,
    queueLength: tracks.length,
    queuePosition: queueStartBoundary(tracks, trackIndex, durations),
    queueDuration: queueDuration(tracks, durations),
  };
}

function timelineSnapshot(track: AudioTrack, ctx: LockScreenQueueContext): PushedTimeline {
  const timeline = lockScreenQueueTimeline(ctx);
  return timeline ? { trackId: track.id, ...timeline } : null;
}

/**
 * Point the native lock-screen Now Playing / Android media notification at
 * `track` on `targetPlayer`. Called once per track start or hand-off — do NOT
 * call `updateLockScreenMetadata` on every `currentTime` tick (Android logs
 * "service not connected" while the media service is still binding).
 */
export function syncLockScreenForTrack(
  targetPlayer: AudioPlayer,
  track: AudioTrack,
  trackIndex: number,
  tracks: AudioTrack[],
  durations: Record<string, number>,
): void {
  const queueCtx = lockScreenQueueContext(tracks, trackIndex, durations);
  pushedTimelines.set(targetPlayer, timelineSnapshot(track, queueCtx));
  // Prompt only if still undetermined (e.g. user skipped onboarding permissions).
  void ensureAndroidMediaNotificationPermission().then(() => {
    activateLockScreenControls(targetPlayer, track, queueCtx);
  });
}

/**
 * Re-send the queue timeline when newer duration estimates moved the current
 * track's start or the queue total by at least
 * {@link LOCK_SCREEN_TIMELINE_EPSILON_SECONDS}. A no-op until
 * {@link syncLockScreenForTrack} has registered `track` on `targetPlayer`.
 * Returns whether an update was sent.
 */
export function refreshLockScreenTimeline(
  targetPlayer: AudioPlayer,
  track: AudioTrack,
  trackIndex: number,
  tracks: AudioTrack[],
  durations: Record<string, number>,
): boolean {
  if (!pushedTimelines.has(targetPlayer)) return false;
  const pushed = pushedTimelines.get(targetPlayer) ?? null;
  if (pushed != null && pushed.trackId !== track.id) return false;

  const queueCtx = lockScreenQueueContext(tracks, trackIndex, durations);
  const next = timelineSnapshot(track, queueCtx);
  if (next == null) return false;
  if (
    pushed != null &&
    Math.abs(pushed.start - next.start) < LOCK_SCREEN_TIMELINE_EPSILON_SECONDS &&
    Math.abs(pushed.total - next.total) < LOCK_SCREEN_TIMELINE_EPSILON_SECONDS
  ) {
    return false;
  }

  pushedTimelines.set(targetPlayer, next);
  updateLockScreenControls(targetPlayer, track, queueCtx);
  return true;
}

/** Forget what was pushed to `targetPlayer` (lock-screen controls torn down). */
export function forgetLockScreenTimeline(targetPlayer: AudioPlayer): void {
  pushedTimelines.delete(targetPlayer);
}
