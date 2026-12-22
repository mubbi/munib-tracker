/**
 * Version-gate platforms: one `app_versions` row each (API `GET /version/meta`,
 * `X-App-Platform` header, admin Versions module).
 *
 * A version platform is a separately released build, not just an OS. Apple TV ships
 * its own tvOS binary under the iPhone App Store record, and Android TV / Fire TV its
 * own Leanback AAB/APK under the phone Play package, each with its own marketing
 * version (`EXPO_TVOS_APP_VERSION` / `EXPO_ANDROID_TV_APP_VERSION`). Gating a TV
 * build on the phone row would show update prompts for versions that TV never got.
 *
 * Wear OS and watchOS are deliberately absent: both are native apps that never call
 * the API (they read snapshots from the phone), the watchOS app is embedded in the
 * iPhone build and the Wear app ships with the phone's marketing version, so a row
 * for them would have no client to gate.
 */
export const APP_VERSION_PLATFORMS = ["ios", "android", "web", "tvos", "android-tv"] as const;

export type AppVersionPlatform = (typeof APP_VERSION_PLATFORMS)[number];

/** TV version platforms: the client opens the TV store app and ignores `storeUrl`. */
export const TV_APP_VERSION_PLATFORMS = [
  "tvos",
  "android-tv",
] as const satisfies readonly AppVersionPlatform[];

/** Admin labels — which installs each row gates. */
export const APP_VERSION_PLATFORM_LABELS: Record<AppVersionPlatform, string> = {
  ios: "iPhone / iPad (+ Apple Watch)",
  android: "Android phone / tablet (+ Wear OS)",
  web: "Web / PWA",
  tvos: "Apple TV",
  "android-tv": "Android TV / Fire TV",
};

export function isAppVersionPlatform(value: string): value is AppVersionPlatform {
  return (APP_VERSION_PLATFORMS as readonly string[]).includes(value);
}

export function isTvAppVersionPlatform(platform: AppVersionPlatform): boolean {
  return (TV_APP_VERSION_PLATFORMS as readonly string[]).includes(platform);
}

/**
 * Normalize an `X-App-Platform` value. Unknown or missing values fall back to `web`,
 * matching clients that predate the header.
 */
export function normalizeAppVersionPlatform(platform: string | undefined): AppVersionPlatform {
  if (!platform || typeof platform !== "string") return "web";
  const p = platform.trim().toLowerCase();
  if (p === "ios" || p === "iphone" || p === "ipad") return "ios";
  if (p === "android") return "android";
  if (p === "tvos" || p === "appletv" || p === "apple-tv") return "tvos";
  if (p === "android-tv" || p === "androidtv" || p === "firetv" || p === "fire-tv") {
    return "android-tv";
  }
  return "web";
}

/** Version platform for a runtime OS (`Platform.OS`) and TV flag (`Platform.isTV`). */
export function resolveAppVersionPlatform(
  os: string | undefined,
  { tv }: { tv: boolean },
): AppVersionPlatform {
  const base = normalizeAppVersionPlatform(os);
  if (tv && base === "ios") return "tvos";
  if (tv && base === "android") return "android-tv";
  return base;
}
