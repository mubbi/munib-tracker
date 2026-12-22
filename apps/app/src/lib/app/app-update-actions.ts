import type { AppVersionMeta } from "@munib-tracker/api-client";
import {
  buildLocalizedAndroidPlayStoreUrl,
  buildLocalizedIosAppStoreUrl,
  OFFICIAL_IOS_APP_STORE_ID,
} from "@munib-tracker/shared/constants";
import Constants from "expo-constants";
import { Linking, Platform } from "react-native";
import { markWebSoftUpdateDismissedSync } from "@/lib/app/app-update-dismiss";
import { isFireTV, isTV } from "@/lib/platform/is-tv";

const TRUSTED_STORE_HOSTS = ["play.google.com", "apps.apple.com", "testflight.apple.com"];

function isTrustedStoreUrl(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    if (protocol !== "https:") return false;
    return TRUSTED_STORE_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/** Prefer cache-busted navigation so browsers load a fresh JS bundle. */
export function reloadWebWithCacheBust(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("_cb", String(Date.now()));
    window.location.assign(url.toString());
  } catch {
    window.location.reload();
  }
}

/**
 * Android TV / Fire TV store listing as an app deep link. A web store URL would
 * launch a browser, which TVs either lack or must not be sent to (Android TV
 * quality TV-WB). Fire TV has no Play Store at all — it installs from the
 * Amazon Appstore (`amzn://apps/android?p=…`).
 */
function resolveTvAndroidStoreUrl(): string | null {
  const pkg = Constants.expoConfig?.android?.package;
  if (!pkg) return null;
  const id = encodeURIComponent(pkg);
  return isFireTV() ? `amzn://apps/android?p=${id}` : `market://details?id=${id}`;
}

/**
 * Apple TV store links, tried in order. Apple TV shares the iPhone App Store record
 * (same bundle ID / app id), but tvOS has no browser and documents no App Store URL
 * scheme: `com.apple.TVAppStore://` (the tvOS App Store bundle id) and `itms-apps://`
 * are the known working deep links, with the https listing as the last resort.
 */
export function resolveTvosStoreUrls(): [string, ...string[]] {
  const path = `itunes.apple.com/app/id${OFFICIAL_IOS_APP_STORE_ID}`;
  return [
    `com.apple.TVAppStore://${path}`,
    `itms-apps://${path}`,
    `https://apps.apple.com/app/id${OFFICIAL_IOS_APP_STORE_ID}`,
  ];
}

/**
 * Store link for this build. TV builds always deep-link into the TV's own store app
 * and ignore the server `storeUrl`, which is a phone (web) listing.
 */
export function resolveStoreUrl(meta: AppVersionMeta, locale?: string): string | null {
  if (Platform.OS === "android" && isTV()) {
    return resolveTvAndroidStoreUrl();
  }
  if (Platform.OS === "ios" && isTV()) {
    return resolveTvosStoreUrls()[0];
  }
  if (meta.storeUrl && isTrustedStoreUrl(meta.storeUrl)) {
    return meta.storeUrl;
  }
  if (Platform.OS === "android") {
    const pkg = Constants.expoConfig?.android?.package;
    if (pkg) {
      return buildLocalizedAndroidPlayStoreUrl(locale);
    }
  }
  if (Platform.OS === "ios") {
    return buildLocalizedIosAppStoreUrl(locale);
  }
  return null;
}

/** Open the first URL the OS accepts. `false` when none opened (the prompt stays up). */
async function openFirstUrl(urls: readonly string[]): Promise<boolean> {
  for (const url of urls) {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      // No handler on this OS version — try the next link.
    }
  }
  return false;
}

/**
 * Open the store (native) or reload with a cache bust (web). Never throws; resolves
 * `false` when no store could be opened so the UI can say so instead of doing nothing.
 */
export async function performAppUpdate(
  meta: AppVersionMeta,
  options?: { isHard?: boolean; locale?: string },
): Promise<boolean> {
  if (Platform.OS === "ios" && isTV()) {
    return openFirstUrl(resolveTvosStoreUrls());
  }
  const storeUrl = resolveStoreUrl(meta, options?.locale);
  if (storeUrl) {
    return openFirstUrl([storeUrl]);
  }
  if (Platform.OS === "web") {
    if (!options?.isHard && meta.latestVersion) {
      markWebSoftUpdateDismissedSync(meta.latestVersion);
    }
    reloadWebWithCacheBust();
    return true;
  }
  return false;
}

export function isWebPlatform(): boolean {
  return Platform.OS === "web";
}
