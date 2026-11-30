/**
 * What App Lock changes on this device — the disclosure shown when App Lock is
 * turned on, on the App Lock settings screen, and once to users who had it on
 * before the disclosure existed. Pure, so the per-platform list is unit-tested.
 *
 * Every line describes behaviour the code implements today (see
 * docs/NATIVE_SURFACES.md → "App Lock and native surfaces"):
 * - PIN on open: `pin-lock-provider`; app-switcher cover: `pin-privacy-cover`.
 * - Android `FLAG_SECURE` (recents, screenshots, recordings): `app-lock-native`.
 *   iOS screenshots are not blocked, so iOS doesn't claim it.
 * - Marks from outside the app open `/mark-current` (PIN, then confirm): iOS
 *   widgets / Live Activity / reminder action / focus-lock "I've prayed";
 *   Android widgets / ongoing notification / reminder action / launcher
 *   shortcut / focus-lock overlay. The iOS reminder action also needs the
 *   device unlocked (`isAuthenticationRequired`).
 * - iOS Siri / Shortcuts mark intents refuse and say to open the app.
 * - Apple Watch (iOS) / Wear OS (Android) can't mark; they show
 *   `widgets.watch.appLocked`. Worded so it doesn't claim a watch is paired.
 * - Marks already queued are held until unlock (`use-external-command-processor`).
 *
 * App Lock isn't offered on web or TV (`/settings/app-lock` bounces), so those
 * get no items and the disclosure is skipped.
 */

import type { SymbolViewProps } from "expo-symbols";

export type AppLockPlatform = "ios" | "android" | "web" | "windows" | "macos";

export type AppLockLimitId =
  | "pinOnOpen"
  | "hiddenInSwitcher"
  | "hiddenInRecentsNoScreenshots"
  | "markOpensApp"
  | "reminderNeedsDeviceUnlock"
  | "siriCantMark"
  | "watchCantMark"
  | "wearCantMark"
  | "heldUntilUnlock";

export type AppLockLimit = {
  id: AppLockLimitId;
  /** i18n key of the line (`pinLock.limits.*`). */
  textKey: string;
  icon: SymbolViewProps["name"];
};

const LIMITS: Record<AppLockLimitId, AppLockLimit> = {
  pinOnOpen: {
    id: "pinOnOpen",
    textKey: "pinLock.limits.pinOnOpen",
    icon: { ios: "lock.fill", android: "lock", web: "lock" },
  },
  hiddenInSwitcher: {
    id: "hiddenInSwitcher",
    textKey: "pinLock.limits.hiddenInSwitcher",
    icon: { ios: "eye.slash.fill", android: "visibility_off", web: "visibility_off" },
  },
  hiddenInRecentsNoScreenshots: {
    id: "hiddenInRecentsNoScreenshots",
    textKey: "pinLock.limits.hiddenInRecentsNoScreenshots",
    icon: { ios: "eye.slash.fill", android: "visibility_off", web: "visibility_off" },
  },
  markOpensApp: {
    id: "markOpensApp",
    // Replaced per platform in `appLockLimitsFor`.
    textKey: "pinLock.limits.markOpensAppAndroid",
    icon: { ios: "checkmark.circle", android: "check_circle", web: "check_circle" },
  },
  reminderNeedsDeviceUnlock: {
    id: "reminderNeedsDeviceUnlock",
    textKey: "pinLock.limits.reminderNeedsDeviceUnlock",
    icon: { ios: "bell.fill", android: "notifications", web: "notifications" },
  },
  siriCantMark: {
    id: "siriCantMark",
    textKey: "pinLock.limits.siriCantMark",
    icon: { ios: "mic.fill", android: "mic", web: "mic" },
  },
  watchCantMark: {
    id: "watchCantMark",
    textKey: "pinLock.limits.watchCantMark",
    icon: { ios: "applewatch", android: "watch", web: "watch" },
  },
  wearCantMark: {
    id: "wearCantMark",
    textKey: "pinLock.limits.wearCantMark",
    icon: { ios: "applewatch", android: "watch", web: "watch" },
  },
  heldUntilUnlock: {
    id: "heldUntilUnlock",
    textKey: "pinLock.limits.heldUntilUnlock",
    icon: { ios: "clock.fill", android: "schedule", web: "schedule" },
  },
};

const BY_PLATFORM: Partial<Record<AppLockPlatform, AppLockLimitId[]>> = {
  ios: [
    "pinOnOpen",
    "hiddenInSwitcher",
    "markOpensApp",
    "reminderNeedsDeviceUnlock",
    "siriCantMark",
    "watchCantMark",
    "heldUntilUnlock",
  ],
  android: [
    "pinOnOpen",
    "hiddenInRecentsNoScreenshots",
    "markOpensApp",
    "wearCantMark",
    "heldUntilUnlock",
  ],
};

/**
 * The lines that apply to `os` (Platform.OS); none on TV, web or desktop, where
 * App Lock isn't offered. The Mark line is worded per platform (`markOpensAppIos`
 * / `markOpensAppAndroid`) because the surfaces differ.
 */
export function appLockLimitsFor(input: { os: AppLockPlatform; tv: boolean }): AppLockLimit[] {
  if (input.tv) return [];
  const ids = BY_PLATFORM[input.os] ?? [];
  return ids.map((id) => {
    const limit = LIMITS[id];
    if (id !== "markOpensApp") return limit;
    return {
      ...limit,
      textKey:
        input.os === "ios"
          ? "pinLock.limits.markOpensAppIos"
          : "pinLock.limits.markOpensAppAndroid",
    };
  });
}
