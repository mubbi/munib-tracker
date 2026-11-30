import { Platform } from "react-native";

import { APP_LOCK_FLAG_KEY, WIDGET_APP_GROUP } from "@/lib/appSurfaces/config";
import {
  nativeSetAppLockEnabled,
  nativeSetSecureWindow,
} from "@/lib/external-commands/native-bridge";
import { isTV } from "@/lib/platform/is-tv";

/**
 * Tells the native side whether App Lock is on (phone builds only; no-op on web
 * and TV). The native code using it is UNTESTED ON DEVICE — see
 * docs/NATIVE_SURFACES.md#untested-native-changes--device-qa-before-release.
 *
 * - Android: `FLAG_SECURE` on the main window (MOB-SEC-9: blank recents
 *   thumbnail, no screenshots) and the prefs flag the ongoing notification's
 *   Mark action reads (MOB-SEC-15).
 * - iOS: the App Group flag (`ExternalCommandQueue.isAppLockEnabled`) the Siri /
 *   widget / Live Activity mark intents and widget views read (MOB-SEC-15), then
 *   a widget + control reload so Mark buttons hide or come back.
 * - Both: the Salah reminder's "Mark prayed" action opens the app while it is on
 *   (`setReminderMarkActionOpensApp`), and `isAppLockOnNow()` lets the action
 *   handler route to the confirm screen instead of queueing a mark.
 */
export async function syncAppLockToNative(enabled: boolean): Promise<void> {
  appLockOn = enabled;
  if (isTV()) return;
  if (Platform.OS === "android") {
    await Promise.all([
      nativeSetSecureWindow(enabled),
      nativeSetAppLockEnabled(enabled),
      refreshReminderMarkAction(enabled),
    ]);
  } else if (Platform.OS === "ios") {
    await Promise.all([writeIosAppLockFlag(enabled), refreshReminderMarkAction(enabled)]);
  }
}

/** Last App Lock state mirrored by `syncAppLockToNative` (false until the PIN state loads). */
let appLockOn = false;

/** True once App Lock is known to be on — for non-React code (the notification action handler). */
export function isAppLockOnNow(): boolean {
  return appLockOn;
}

async function refreshReminderMarkAction(enabled: boolean): Promise<void> {
  try {
    const { setReminderMarkActionOpensApp } = await import("@/notifications/scheduler");
    await setReminderMarkActionOpensApp(enabled);
  } catch {
    /* expo-notifications unavailable (Expo Go): nothing registered to refresh. */
  }
}

/**
 * Android: re-applies `FLAG_SECURE` — an activity recreated while the app was in
 * the background starts with a fresh window, without the flag.
 */
export async function reapplySecureWindow(enabled: boolean): Promise<void> {
  if (Platform.OS !== "android" || isTV()) return;
  await nativeSetSecureWindow(enabled);
}

async function writeIosAppLockFlag(enabled: boolean): Promise<void> {
  try {
    const { ExtensionStorage } = await import("@bacons/apple-targets/build/ExtensionStorage");
    // `setInt` → UserDefaults integer; Swift reads it with `bool(forKey:)`.
    new ExtensionStorage(WIDGET_APP_GROUP).set(APP_LOCK_FLAG_KEY, enabled ? 1 : 0);
    ExtensionStorage.reloadWidget();
    ExtensionStorage.reloadControls();
  } catch {
    /* ExtensionStorage unavailable (Expo Go). */
  }
}
