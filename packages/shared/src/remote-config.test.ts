import { describe, expect, it } from "vitest";
import { APP_VERSION_PLATFORMS } from "./app-version-platforms";
import {
  buildRemoteConfig,
  defaultRemoteConfig,
  parseRemoteConfig,
  parseRemoteConfigBanner,
  REMOTE_CONFIG_BANNER_MAX_LENGTH,
  REMOTE_CONFIG_PLATFORMS,
  REMOTE_CONFIG_SWITCHES,
  remoteConfigBannerFor,
  remoteConfigSwitchKey,
} from "./remote-config";

const banner = { id: "b1", message: "Sync is slow today", severity: "warning", platforms: null };

describe("remote config", () => {
  it("keeps its platform list in step with the version platforms", () => {
    expect([...REMOTE_CONFIG_PLATFORMS]).toEqual([...APP_VERSION_PLATFORMS]);
  });

  it("defaults every switch on with no banner", () => {
    const config = defaultRemoteConfig();
    expect(REMOTE_CONFIG_SWITCHES.every((name) => config.switches[name])).toBe(true);
    expect(config.banner).toBeNull();
  });

  it("merges stored rows and ignores unknown or malformed ones", () => {
    const config = buildRemoteConfig([
      { key: remoteConfigSwitchKey("masjid_finder"), value: { enabled: false } },
      { key: remoteConfigSwitchKey("oauth_apple"), value: { enabled: "no" } },
      { key: "switch:unknown", value: { enabled: false } },
      { key: "banner", value: banner },
    ]);
    expect(config.switches.masjid_finder).toBe(false);
    expect(config.switches.oauth_apple).toBe(true);
    expect(config.banner).toEqual(banner);
  });

  it("fails open on a malformed body", () => {
    expect(parseRemoteConfig(null)).toEqual(defaultRemoteConfig());
    expect(parseRemoteConfig({ switches: { cloud_sync_upload: 0 }, banner: 5 })).toEqual(
      defaultRemoteConfig(),
    );
    expect(parseRemoteConfig({ switches: { nearby_join: false } }).switches.nearby_join).toBe(
      false,
    );
  });

  it("rejects banners without text, a known severity or a known platform", () => {
    expect(parseRemoteConfigBanner({ ...banner, message: "  " })).toBeNull();
    expect(parseRemoteConfigBanner({ ...banner, severity: "loud" })).toBeNull();
    expect(parseRemoteConfigBanner({ ...banner, platforms: ["symbian"] })).toBeNull();
    expect(parseRemoteConfigBanner({ ...banner, platforms: "ios" })).toBeNull();
    const long = parseRemoteConfigBanner({ ...banner, message: "x".repeat(400) });
    expect(long?.message).toHaveLength(REMOTE_CONFIG_BANNER_MAX_LENGTH);
  });

  it("shows a platform-filtered banner only on its platforms", () => {
    const config = buildRemoteConfig([
      { key: "banner", value: { ...banner, platforms: ["ios", "symbian"] } },
    ]);
    expect(config.banner?.platforms).toEqual(["ios"]);
    expect(remoteConfigBannerFor(config, "ios")?.id).toBe("b1");
    expect(remoteConfigBannerFor(config, "android")).toBeNull();
    expect(remoteConfigBannerFor(defaultRemoteConfig(), "ios")).toBeNull();
  });
});
