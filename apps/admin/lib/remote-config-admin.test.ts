import { APP_VERSION_PLATFORMS } from "@munib-tracker/shared/app-version-platforms";
import { listRecitationModelFiles } from "@munib-tracker/shared/recitation-models";
import {
  MODEL_SOURCES_MAX_URLS_PER_FILE,
  REMOTE_CONFIG_BANNER_MAX_LENGTH,
} from "@munib-tracker/shared/remote-config";
import { describe, expect, it } from "vitest";
import {
  describeRemoteConfig,
  isKnownModelFile,
  isRemoteConfigSwitch,
  parseBannerForm,
  parseModelSourcesForm,
  remoteConfigAttentionCount,
  withModelSources,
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

describe("model sources form (D91)", () => {
  const [first] = listRecitationModelFiles();

  it("knows only pinned catalog files", () => {
    expect(isKnownModelFile(first?.sha256)).toBe(true);
    expect(isKnownModelFile("0".repeat(64))).toBe(false);
    expect(isKnownModelFile(undefined)).toBe(false);
  });

  it("reads one https URL per line, ignoring blanks and duplicates", () => {
    expect(
      parseModelSourcesForm(
        "https://a.example/m.onnx\r\n\n  https://b.example/m.onnx \nhttps://a.example/m.onnx",
      ),
    ).toEqual({ ok: true, urls: ["https://a.example/m.onnx", "https://b.example/m.onnx"] });
    expect(parseModelSourcesForm("")).toEqual({ ok: true, urls: [] });
    expect(parseModelSourcesForm(null)).toEqual({ ok: true, urls: [] });
  });

  it("rejects the whole form on any bad line or too many URLs", () => {
    expect(parseModelSourcesForm("https://a.example/m\nhttp://b.example/m")).toEqual({ ok: false });
    expect(parseModelSourcesForm("https://u:p@a.example/m")).toEqual({ ok: false });
    const many = Array.from(
      { length: MODEL_SOURCES_MAX_URLS_PER_FILE + 1 },
      (_, i) => `https://m${i}.example/f`,
    ).join("\n");
    expect(parseModelSourcesForm(many)).toEqual({ ok: false });
  });

  it("replaces or removes one file's sources and leaves the rest", () => {
    const a = "a".repeat(64);
    const b = "b".repeat(64);
    const sources = { [a]: ["https://a.example/1"], [b]: ["https://b.example/1"] };
    expect(withModelSources(sources, a, ["https://a.example/2"])).toEqual({
      [a]: ["https://a.example/2"],
      [b]: ["https://b.example/1"],
    });
    expect(withModelSources(sources, a, [])).toEqual({ [b]: ["https://b.example/1"] });
    expect(sources[a]).toEqual(["https://a.example/1"]);
  });
});
