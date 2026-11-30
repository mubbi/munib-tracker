import type { AudioLockScreenOptions, AudioMetadata } from "expo-audio";
import { type AudioPlayer, requestNotificationPermissionsAsync } from "expo-audio";
import { Image, Platform } from "react-native";

import i18n from "@/i18n";

import {
  type LockScreenQueueContext,
  lockScreenQueueTimeline,
} from "@/lib/audio-lock-screen-timeline";
import { PLAYER_SEEK_STEP_SECONDS } from "@/lib/audio-seek-step";
import { isTV } from "@/lib/platform/is-tv";

const APP_ICON = require("../../assets/images/icon.png");

export type LockScreenTrackInfo = {
  title: string;
  subtitle?: string;
  playlistPrimary?: string;
  /** "Artist" line (e.g. Qur'an reciter); `subtitle` then moves to the album line. */
  lockScreenArtist?: string;
};

export type { LockScreenQueueContext } from "@/lib/audio-lock-screen-timeline";

let cachedArtworkUrl: string | undefined;
let androidNotificationPermissionRequested = false;

/** Resolve the bundled app icon to a URI the native lock-screen APIs can load. */
export function getLockScreenArtworkUrl(): string | undefined {
  if (cachedArtworkUrl) return cachedArtworkUrl;
  const resolved = Image.resolveAssetSource(APP_ICON);
  if (resolved?.uri) cachedArtworkUrl = resolved.uri;
  return cachedArtworkUrl;
}

/**
 * Build Now Playing / media-notification metadata for a track.
 *
 * - **title** — what is playing (surah, dua, name).
 * - **artist** — who: the reciter when known (`lockScreenArtist`), else the
 *   track's subtitle / playlist line, else the app name.
 * - **album** — where in the queue: "Ayah 3 · 3 of 7" for a reciter track,
 *   "3 of 7" for other queues, the app name for a single track. The OS already
 *   labels the panel "Now Playing", so we never repeat it here.
 * - **queueStartTime / queueDuration** — for a multi-track queue (a surah read
 *   ayah by ayah), the lock screen shows elapsed / total time across the whole
 *   queue instead of the current ayah file, and its seek bar and skip buttons
 *   move through the queue (patched expo-audio emits `lockScreenSeekRequest`).
 */
export function buildLockScreenMetadata(
  track: LockScreenTrackInfo,
  queue?: LockScreenQueueContext,
): AudioMetadata {
  const appName = i18n.t("common.appName");
  const subtitle = track.subtitle?.trim();
  const reciter = track.lockScreenArtist?.trim();
  const position =
    queue != null && queue.queueLength > 1
      ? i18n.t("player.trackOf", { current: queue.queueIndex + 1, total: queue.queueLength })
      : undefined;

  const artist = reciter || subtitle || track.playlistPrimary?.trim() || appName;
  const albumParts = reciter && subtitle ? [subtitle, position] : [position];
  const albumTitle = albumParts.filter(Boolean).join(" · ") || appName;

  const metadata: AudioMetadata = {
    title: track.title,
    artist,
    albumTitle,
  };
  const artworkUrl = getLockScreenArtworkUrl();
  if (artworkUrl) metadata.artworkUrl = artworkUrl;
  const timeline = lockScreenQueueTimeline(queue);
  if (timeline) {
    metadata.queueStartTime = timeline.start;
    metadata.queueDuration = timeline.total;
  }
  return metadata;
}

/**
 * Lock-screen / media-notification transport for the shared player.
 *
 * Seek ±{@link PLAYER_SEEK_STEP_SECONDS}s only when a queue is loaded (matching
 * the in-app skip buttons). With a queue timeline in the metadata those seeks
 * move through the whole queue, crossing ayah boundaries. Native next / previous
 * track is deliberately not enabled: expo-audio only routes those commands to an
 * `AudioPlaylist`, while our queue is JS-driven over two `AudioPlayer`s (gapless
 * A/B hand-off, Qur'an repeat plans, translation TTS between ayahs, clip ends).
 */
export function buildLockScreenOptions(hasQueue: boolean): AudioLockScreenOptions {
  return {
    showSeekForward: hasQueue,
    showSeekBackward: hasQueue,
    seekForwardIntervalSeconds: PLAYER_SEEK_STEP_SECONDS,
    seekBackwardIntervalSeconds: PLAYER_SEEK_STEP_SECONDS,
  };
}

/** Register the active player with OS lock-screen / notification media controls. */
export function activateLockScreenControls(
  player: AudioPlayer,
  track: LockScreenTrackInfo,
  queue: LockScreenQueueContext,
): void {
  if (Platform.OS === "web" || isTV()) return;
  const hasQueue = queue.queueLength > 1;

  try {
    player.setActiveForLockScreen(
      true,
      buildLockScreenMetadata(track, queue),
      buildLockScreenOptions(hasQueue),
    );
  } catch {
    // Non-fatal: in-app playback still works.
  }
}

/** Refresh title/artist on the lock screen when the track changes on the same player. */
export function updateLockScreenControls(
  player: AudioPlayer,
  track: LockScreenTrackInfo,
  queue: LockScreenQueueContext,
): void {
  if (Platform.OS === "web" || isTV()) return;

  try {
    player.updateLockScreenMetadata(buildLockScreenMetadata(track, queue));
  } catch {
    // Non-fatal
  }
}

/** Tear down lock-screen controls when playback stops. */
export function deactivateLockScreenControls(player: AudioPlayer): void {
  if (Platform.OS === "web" || isTV()) return;
  try {
    player.setActiveForLockScreen(false);
  } catch {
    try {
      player.clearLockScreenControls();
    } catch {
      // ignore
    }
  }
}

/**
 * Android 13+ needs notification permission for the media playback notification.
 * Only prompts when status is still undetermined — never at cold start, and never
 * after the user already allowed/denied during onboarding or settings.
 */
export async function ensureAndroidMediaNotificationPermission(): Promise<void> {
  if (Platform.OS !== "android" || isTV() || androidNotificationPermissionRequested) return;
  androidNotificationPermissionRequested = true;
  try {
    const { readNotificationPermissionUiState, requestNotificationPermission } = await import(
      "@/lib/notifications/permissions"
    );
    const status = await readNotificationPermissionUiState();
    if (status === "granted" || status === "denied") return;
    await requestNotificationPermission();
  } catch {
    // Fallback for environments where expo-notifications isn't available yet.
    try {
      await requestNotificationPermissionsAsync();
    } catch {
      // Playback may still work; controls can be limited without permission.
    }
  }
}
