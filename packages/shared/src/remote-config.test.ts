import { describe, expect, it } from "vitest";
import { APP_VERSION_PLATFORMS } from "./app-version-platforms";
import {
  buildRemoteConfig,
  defaultRemoteConfig,
  MODEL_SOURCES_MAX_FILES,
  MODEL_SOURCES_MAX_URLS_PER_FILE,
  parseModelSources,
  parseRemoteConfig,
  parseRemoteConfigBanner,
  REMOTE_CONFIG_BANNER_MAX_LENGTH,
  REMOTE_CONFIG_MODEL_SOURCES_KEY,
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

  describe("model sources (D91)", () => {
    const sha = "a".repeat(64);
    const other = "b".repeat(64);

    it("defaults to none", () => {
      expect(defaultRemoteConfig().modelSources).toEqual({});
    });

    it("keeps https URLs keyed by a SHA-256 and drops everything else", () => {
      expect(
        parseModelSources({
          [sha.toUpperCase()]: [
            " https://cdn.example.org/m.onnx ",
            "https://cdn.example.org/m.onnx",
            "http://insecure.example.org/m.onnx",
            "https://user:pw@example.org/m.onnx",
            "ftp://example.org/m.onnx",
            "not a url",
            42,
          ],
          "not-a-sha": ["https://example.org/x"],
          [other]: "https://example.org/x",
          ["c".repeat(64)]: [],
        }),
      ).toEqual({ [sha]: ["https://cdn.example.org/m.onnx"] });
      expect(parseModelSources(null)).toEqual({});
      expect(parseModelSources(["https://example.org"])).toEqual({});
    });

    it("caps URLs per file and the number of files", () => {
      const urls = Array.from({ length: 9 }, (_, i) => `https://m${i}.example.org/f`);
      expect(parseModelSources({ [sha]: urls })[sha]).toHaveLength(MODEL_SOURCES_MAX_URLS_PER_FILE);
      const many = Object.fromEntries(
        Array.from({ length: MODEL_SOURCES_MAX_FILES + 3 }, (_, i) => [
          i.toString(16).padStart(64, "0"),
          ["https://example.org/f"],
        ]),
      );
      expect(Object.keys(parseModelSources(many))).toHaveLength(MODEL_SOURCES_MAX_FILES);
    });

    it("reads the stored row and the served body", () => {
      const stored = buildRemoteConfig([
        {
          key: REMOTE_CONFIG_MODEL_SOURCES_KEY,
          value: { sources: { [sha]: ["https://a.example/f"] } },
        },
      ]);
      expect(stored.modelSources).toEqual({ [sha]: ["https://a.example/f"] });
      expect(
        buildRemoteConfig([{ key: REMOTE_CONFIG_MODEL_SOURCES_KEY, value: "junk" }]).modelSources,
      ).toEqual({});
      expect(
        parseRemoteConfig({ modelSources: { [sha]: ["https://a.example/f"] } }).modelSources,
      ).toEqual({ [sha]: ["https://a.example/f"] });
      expect(parseRemoteConfig({ modelSources: 5 }).modelSources).toEqual({});
    });
  });
});
