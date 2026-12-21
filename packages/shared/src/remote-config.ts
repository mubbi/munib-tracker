/**
 * Remote config (DECISIONS D85): kill switches for features that depend on
 * outside services, plus one in-app banner. Admins edit it (`/remote-config`);
 * the API serves the merged view at `GET /api/v1/remote-config` (public,
 * short-lived cache); the app reads it on launch and on foreground.
 *
 * Fail-open: anything missing, unknown or malformed resolves to the defaults
 * (every switch on, no banner). A switch only ever turns a feature *off*, and
 * older app builds ignore all of it.
 *
 * Storage (`app_remote_config`): one row per key — `switch:<name>` holds
 * `{ enabled: boolean }`, `banner` holds a {@link RemoteConfigBanner} or null.
 */
// Self-contained on purpose: the API type-checks shared sources as NodeNext,
// where an extensionless relative import fails (TS2835). The test asserts this
// list equals `APP_VERSION_PLATFORMS`.
export const REMOTE_CONFIG_PLATFORMS = ["ios", "android", "web", "tvos", "android-tv"] as const;
type AppVersionPlatform = (typeof REMOTE_CONFIG_PLATFORMS)[number];

function isAppVersionPlatform(value: string): value is AppVersionPlatform {
  return (REMOTE_CONFIG_PLATFORMS as readonly string[]).includes(value);
}

export const REMOTE_CONFIG_SWITCHES = [
  "masjid_finder",
  "nearby_join",
  "cloud_sync_upload",
  "oauth_google",
  "oauth_apple",
  "oauth_facebook",
] as const;

export type RemoteConfigSwitch = (typeof REMOTE_CONFIG_SWITCHES)[number];

/** Admin labels + what turning a switch off does in the app. */
export const REMOTE_CONFIG_SWITCH_INFO: Record<RemoteConfigSwitch, { label: string; off: string }> =
  {
    masjid_finder: {
      label: "Masjid finder",
      off: "Hides the masjid search and shows a 'temporarily unavailable' note.",
    },
    nearby_join: {
      label: "Nearby circle join",
      off: "Hides joining a circle by Bluetooth nearby; invite links and codes still work.",
    },
    cloud_sync_upload: {
      label: "Cloud sync upload",
      off: "Pauses uploading changes; data stays on the device and uploads when switched back on.",
    },
    oauth_google: {
      label: "Sign in with Google",
      off: "Hides the Google button on sign-in and account linking.",
    },
    oauth_apple: {
      label: "Sign in with Apple",
      off: "Hides the Apple button on sign-in and account linking.",
    },
    oauth_facebook: {
      label: "Sign in with Facebook",
      off: "Hides the Facebook button on sign-in and account linking.",
    },
  };

export const REMOTE_CONFIG_BANNER_SEVERITIES = ["info", "warning", "critical"] as const;
export type RemoteConfigBannerSeverity = (typeof REMOTE_CONFIG_BANNER_SEVERITIES)[number];

export const REMOTE_CONFIG_BANNER_MAX_LENGTH = 280;

export interface RemoteConfigBanner {
  /** Changes on every edit, so a banner the user dismissed shows again once changed. */
  id: string;
  message: string;
  severity: RemoteConfigBannerSeverity;
  /** Platforms that show it; `null` = every platform. */
  platforms: AppVersionPlatform[] | null;
}

export interface RemoteConfig {
  switches: Record<RemoteConfigSwitch, boolean>;
  banner: RemoteConfigBanner | null;
}

/** Row keys in `app_remote_config`. */
export const REMOTE_CONFIG_BANNER_KEY = "banner";
export function remoteConfigSwitchKey(name: RemoteConfigSwitch): string {
  return `switch:${name}`;
}

/** Seconds clients and the CDN may cache `GET /remote-config`. */
export const REMOTE_CONFIG_CACHE_SECONDS = 60;

export function defaultRemoteConfig(): RemoteConfig {
  return {
    switches: Object.fromEntries(REMOTE_CONFIG_SWITCHES.map((name) => [name, true])) as Record<
      RemoteConfigSwitch,
      boolean
    >,
    banner: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A stored / served banner, or null when it is missing or malformed. */
export function parseRemoteConfigBanner(value: unknown): RemoteConfigBanner | null {
  if (!isRecord(value)) return null;
  const { id, message, severity, platforms } = value;
  if (typeof id !== "string" || !id.trim()) return null;
  if (typeof message !== "string" || !message.trim()) return null;
  if (!(REMOTE_CONFIG_BANNER_SEVERITIES as readonly unknown[]).includes(severity)) return null;
  let parsedPlatforms: AppVersionPlatform[] | null = null;
  if (Array.isArray(platforms)) {
    parsedPlatforms = platforms.filter(
      (p): p is AppVersionPlatform => typeof p === "string" && isAppVersionPlatform(p),
    );
    if (parsedPlatforms.length === 0) return null;
  } else if (platforms != null) {
    return null;
  }
  return {
    id: id.trim(),
    message: message.trim().slice(0, REMOTE_CONFIG_BANNER_MAX_LENGTH),
    severity: severity as RemoteConfigBannerSeverity,
    platforms: parsedPlatforms,
  };
}

/** Merge `app_remote_config` rows into the served view (unknown keys ignored). */
export function buildRemoteConfig(
  rows: ReadonlyArray<{ key: string; value: unknown }>,
): RemoteConfig {
  const config = defaultRemoteConfig();
  for (const row of rows) {
    if (row.key === REMOTE_CONFIG_BANNER_KEY) {
      config.banner = parseRemoteConfigBanner(row.value);
      continue;
    }
    for (const name of REMOTE_CONFIG_SWITCHES) {
      if (row.key === remoteConfigSwitchKey(name) && isRecord(row.value)) {
        if (typeof row.value.enabled === "boolean") config.switches[name] = row.value.enabled;
      }
    }
  }
  return config;
}

/** Client-side: parse a `GET /remote-config` body, failing open to the defaults. */
export function parseRemoteConfig(body: unknown): RemoteConfig {
  const config = defaultRemoteConfig();
  if (!isRecord(body)) return config;
  if (isRecord(body.switches)) {
    for (const name of REMOTE_CONFIG_SWITCHES) {
      const value = body.switches[name];
      if (typeof value === "boolean") config.switches[name] = value;
    }
  }
  config.banner = parseRemoteConfigBanner(body.banner);
  return config;
}

/** The banner this platform should show, if any. */
export function remoteConfigBannerFor(
  config: RemoteConfig,
  platform: AppVersionPlatform,
): RemoteConfigBanner | null {
  const banner = config.banner;
  if (!banner) return null;
  if (banner.platforms && !banner.platforms.includes(platform)) return null;
  return banner;
}
