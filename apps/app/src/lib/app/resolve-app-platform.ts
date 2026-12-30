import type { AppPlatform } from "@munib-tracker/api-client";
import { resolveAppVersionPlatform as resolveVersionPlatformFor } from "@munib-tracker/shared/app-version-platforms";
import { Platform } from "react-native";
import { isFireTV, isTV } from "@/lib/platform/is-tv";

/** OS family (ios / android / web) — feedback and telemetry payloads, never TV-specific. */
export type AppOsPlatform = "ios" | "android" | "web";

/** OS family for API payloads that accept only ios / android / web (feedback, OSS failures). */
export function resolveAppPlatform(): AppOsPlatform {
  if (Platform.OS === "ios" || Platform.OS === "android") return Platform.OS;
  return "web";
}

/**
 * Version-gate platform sent as X-App-Platform: Apple TV → `tvos`, Android TV →
 * `android-tv`, Fire TV → `fire-tv`, otherwise the OS family. TV builds have their own
 * marketing version (EXPO_TVOS_APP_VERSION / EXPO_ANDROID_TV_APP_VERSION /
 * EXPO_FIREOS_APP_VERSION) and their own `app_versions` row, so a phone release never
 * prompts a TV, and a Play release never prompts a Fire TV (Amazon reviews separately).
 */
export function resolveAppVersionPlatform(): AppPlatform {
  return resolveVersionPlatformFor(Platform.OS, { tv: isTV(), fireTv: isFireTV() });
}
