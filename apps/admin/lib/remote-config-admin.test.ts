import { APP_VERSION_PLATFORMS } from "@munib-tracker/shared/app-version-platforms";
import { REMOTE_CONFIG_BANNER_MAX_LENGTH } from "@munib-tracker/shared/remote-config";
import { describe, expect, it } from "vitest";
import {
  describeRemoteConfig,
  isRemoteConfigSwitch,
  parseBannerForm,
  remoteConfigAttentionCount,
} from "./remote-config-admin";

const at = (iso: string) => new Date(iso);

describe("parseBannerForm", () => {
  it("builds a banner with the given id; none or all platforms mean every platform", () => {
    expect(parseBannerForm({ message: " Hi ", severity: "info", platforms: [] }, "b1")).toEqual({
      ok: true,
      banner: { id: "b1", message: "Hi", severity: "info", platforms: null },
    });
    expect(
      parseBannerForm(
        { message: "Hi", severity: "info", platforms: [...APP_VERSION_PLATFORMS] },
        "b",
      ),
    ).toMatchObject({ ok: true, banner: { platforms: null } });
    expect(
      parseBannerForm({ message: "Hi", severity: "warning", platforms: ["ios", "ios"] }, "b"),
    ).toMatchObject({ ok: true, banner: { platforms: ["ios"] } });
  });

  it("rejects empty, oversized, unknown severity or unknown platform input", () => {
    expect(parseBannerForm({ message: "", severity: "info" }, "b")).toEqual({ ok: false });
    expect(
      parseBannerForm(
        { message: "x".repeat(REMOTE_CONFIG_BANNER_MAX_LENGTH + 1), severity: "info" },
        "b",
      ),
    ).toEqual({ ok: false });
    expect(parseBannerForm({ message: 42, severity: "info" }, "b")).toEqual({ ok: false });
    expect(parseBannerForm({ severity: "info" }, "b")).toEqual({ ok: false });
    expect(parseBannerForm({ message: "Hi", severity: "loud" }, "b")).toEqual({ ok: false });
    expect(
      parseBannerForm({ message: "Hi", severity: "info", platforms: ["symbian"] }, "b"),
    ).toEqual({ ok: false });
  });
});

describe("describeRemoteConfig", () => {
  it("lists switches that are off, the latest change and an attention count", () => {
    const state = describeRemoteConfig([
      {
        key: "switch:masjid_finder",
        value: { enabled: false },
        updatedAt: at("2026-12-20T10:00:00Z"),
        updatedByEmail: "a@example.com",
      },
      {
        key: "banner",
        value: { id: "b", message: "Down", severity: "critical", platforms: null },
        updatedAt: at("2026-12-21T10:00:00Z"),
        updatedByEmail: "b@example.com",
      },
    ]);
    expect(state.switchesOff).toEqual(["masjid_finder"]);
    expect(state.lastChange).toEqual({ at: at("2026-12-21T10:00:00Z"), by: "b@example.com" });
    expect(remoteConfigAttentionCount(state)).toBe(2);
  });

  it("keeps the newest change whatever the row order, and ignores a non-critical banner", () => {
    const state = describeRemoteConfig([
      {
        key: "banner",
        value: { id: "b", message: "Heads up", severity: "info", platforms: null },
        updatedAt: at("2026-12-21T10:00:00Z"),
        updatedByEmail: null,
      },
      {
        key: "switch:masjid_finder",
        value: { enabled: true },
        updatedAt: at("2026-12-20T10:00:00Z"),
        updatedByEmail: "a@example.com",
      },
    ]);
    expect(state.lastChange).toEqual({ at: at("2026-12-21T10:00:00Z"), by: null });
    expect(state.switchesOff).toEqual([]);
    expect(remoteConfigAttentionCount(state)).toBe(0);
  });

  it("is all-on with no change recorded when nothing is stored", () => {
    const state = describeRemoteConfig([]);
    expect(state.switchesOff).toEqual([]);
    expect(state.lastChange).toBeNull();
    expect(remoteConfigAttentionCount(state)).toBe(0);
  });

  it("recognises switch names", () => {
    expect(isRemoteConfigSwitch("oauth_apple")).toBe(true);
    expect(isRemoteConfigSwitch("oauth_myspace")).toBe(false);
    expect(isRemoteConfigSwitch(null)).toBe(false);
  });
});
