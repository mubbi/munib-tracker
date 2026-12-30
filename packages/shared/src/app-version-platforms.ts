/**
 * Version-gate platforms: one `app_versions` row each (API `GET /version/meta`,
 * `X-App-Platform` header, admin Versions module).
 *
 * A version platform is a separately released build, not just an OS. Apple TV ships
 * its own tvOS binary under the iPhone App Store record, Android TV its own Leanback
 * AAB under the phone Play package, and Fire TV its own APK on the Amazon Appstore,
 * each with its own marketing version (`EXPO_TVOS_APP_VERSION` /
 * `EXPO_ANDROID_TV_APP_VERSION` / `EXPO_FIREOS_APP_VERSION`). Gating a TV build on
 * another store's row would show (or force) updates that TV cannot install yet.
 *
 * Wear OS and watchOS are deliberately absent: both are native apps that never call
 * the API (they read snapshots from the phone), the watchOS app is embedded in the
 * iPhone build and the Wear app ships with the phone's marketing version, so a row
 * for them would have no client to gate.
 */
export const APP_VERSION_PLATFORMS = [
  "ios",
  "android",
  "web",
  "tvos",
  "android-tv",
  "fire-tv",
] as const;

export type AppVersionPlatform = (typeof APP_VERSION_PLATFORMS)[number];

/** TV version platforms: the client opens the TV store app and ignores `storeUrl`. */
export const TV_APP_VERSION_PLATFORMS = [
  "tvos",
  "android-tv",
  "fire-tv",
] as const satisfies readonly AppVersionPlatform[];

/** Admin labels — which installs each row gates. */
export const APP_VERSION_PLATFORM_LABELS: Record<AppVersionPlatform, string> = {
  ios: "iPhone / iPad (+ Apple Watch)",
  android: "Android phone / tablet (+ Wear OS)",
  web: "Web / PWA",
  tvos: "Apple TV",
  "android-tv": "Android TV",
  "fire-tv": "Fire TV (Amazon Appstore)",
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
  if (p === "android-tv" || p === "androidtv") return "android-tv";
  if (p === "fire-tv" || p === "firetv") return "fire-tv";
  return "web";
}

/**
 * Version platform for a runtime OS (`Platform.OS`), TV flag (`Platform.isTV`) and
 * Fire TV flag (Fire OS reports itself as Android).
 */
export function resolveAppVersionPlatform(
  os: string | undefined,
  { tv, fireTv = false }: { tv: boolean; fireTv?: boolean },
): AppVersionPlatform {
  const base = normalizeAppVersionPlatform(os);
  if (tv && base === "ios") return "tvos";
  if (tv && base === "android") return fireTv ? "fire-tv" : "android-tv";
  return base;
}
