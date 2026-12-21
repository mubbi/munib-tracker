import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AppVersionMeta,
  getAppVersionHeaders,
  getAppVersionInfo,
  mergeAppVersionMeta,
  notifyVersionMetaFromResponse,
  parseVersionMetaFromResponse,
  setAppVersionInfo,
  setVersionMetaCallback,
} from "./app-version-store";

const withHeaders = (headers: Record<string, string>) => new Response(null, { headers });

const meta = (updateRequired: AppVersionMeta["updateRequired"], latestVersion = "2.0.0") => ({
  updateRequired,
  latestVersion,
  minSoftVersion: latestVersion,
  minHardVersion: latestVersion,
  message: null,
  storeUrl: null,
});

afterEach(() => {
  setVersionMetaCallback(null);
  setAppVersionInfo("1.0.0", "web");
});

describe("setAppVersionInfo", () => {
  it("stores a trimmed version and the normalized platform for request headers", () => {
    setAppVersionInfo(" 3.1.4 ", "iPhone");
    expect(getAppVersionInfo()).toEqual({ version: "3.1.4", platform: "ios" });
    expect(getAppVersionHeaders()).toEqual({ "X-App-Version": "3.1.4", "X-App-Platform": "ios" });
  });

  it("falls back to 1.0.0 for a blank or missing version", () => {
    setAppVersionInfo("   ", "android");
    expect(getAppVersionInfo()).toEqual({ version: "1.0.0", platform: "android" });
    setAppVersionInfo(undefined as unknown as string, "web");
    expect(getAppVersionInfo()).toEqual({ version: "1.0.0", platform: "web" });
  });
});

describe("parseVersionMetaFromResponse", () => {
  it("returns null without an update-required header", () => {
    expect(parseVersionMetaFromResponse(withHeaders({}))).toBeNull();
  });

  it("returns null for an unknown update-required value", () => {
    expect(
      parseVersionMetaFromResponse(withHeaders({ "x-app-update-required": "critical" })),
    ).toBeNull();
  });

  it("reads every header, lower-casing the level", () => {
    const response = withHeaders({
      "x-app-update-required": "HARD",
      "x-app-latest-version": "2.5.0",
      "x-app-min-soft-version": "2.4.0",
      "x-app-min-hard-version": "2.0.0",
      "x-app-update-message": "Please update",
      "x-app-store-url": "https://apps.apple.com/app/id1",
    });
    expect(parseVersionMetaFromResponse(response)).toEqual({
      updateRequired: "hard",
      latestVersion: "2.5.0",
      minSoftVersion: "2.4.0",
      minHardVersion: "2.0.0",
      message: "Please update",
      storeUrl: "https://apps.apple.com/app/id1",
    });
  });

  it("defaults the min versions to the latest and the optional text to null", () => {
    const response = withHeaders({
      "x-app-update-required": "soft",
      "x-app-latest-version": "2.5.0",
    });
    expect(parseVersionMetaFromResponse(response)).toEqual({
      updateRequired: "soft",
      latestVersion: "2.5.0",
      minSoftVersion: "2.5.0",
      minHardVersion: "2.5.0",
      message: null,
      storeUrl: null,
    });
  });

  it.each([
    ["Urdu text", "نیا ورژن دستیاب ہے"],
    ["an ellipsis", "A new version is available…"],
  ])("decodes a percent-encoded message with %s", (_label, text) => {
    const response = withHeaders({
      "x-app-update-required": "soft",
      "x-app-update-message-encoded": encodeURIComponent(text),
    });
    expect(parseVersionMetaFromResponse(response)?.message).toBe(text);
  });

  it("prefers the encoded message over the raw one", () => {
    const response = withHeaders({
      "x-app-update-required": "soft",
      "x-app-update-message": "Please update",
      "x-app-update-message-encoded": encodeURIComponent("Please update…"),
    });
    expect(parseVersionMetaFromResponse(response)?.message).toBe("Please update…");
  });

  it("falls back to the raw message when the encoded one is malformed", () => {
    const response = withHeaders({
      "x-app-update-required": "soft",
      "x-app-update-message": "Please update",
      "x-app-update-message-encoded": "%E0%A4%A",
    });
    expect(parseVersionMetaFromResponse(response)?.message).toBe("Please update");
  });

  it("uses an empty latest version when the server omits it", () => {
    expect(
      parseVersionMetaFromResponse(withHeaders({ "x-app-update-required": "none" })),
    ).toMatchObject({ updateRequired: "none", latestVersion: "", minSoftVersion: "" });
  });
});

describe("notifyVersionMetaFromResponse", () => {
  const valid = () =>
    withHeaders({ "x-app-update-required": "soft", "x-app-latest-version": "2.1.0" });

  it("does nothing when no callback is registered", () => {
    const cb = vi.fn();
    setVersionMetaCallback(cb);
    setVersionMetaCallback(null);
    notifyVersionMetaFromResponse(valid());
    expect(cb).not.toHaveBeenCalled();
  });

  it("forwards parsed meta to the callback", () => {
    const cb = vi.fn();
    setVersionMetaCallback(cb);
    notifyVersionMetaFromResponse(valid());
    expect(cb).toHaveBeenCalledWith(meta("soft", "2.1.0"));
  });

  it("skips the callback when the response carries no version meta", () => {
    const cb = vi.fn();
    setVersionMetaCallback(cb);
    notifyVersionMetaFromResponse(withHeaders({}));
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("mergeAppVersionMeta", () => {
  it("lets an incoming none clear any earlier flag", () => {
    const none = meta("none", "3.0.0");
    expect(mergeAppVersionMeta(meta("hard"), none)).toBe(none);
  });

  it("takes the incoming meta when there is nothing (or none) before it", () => {
    const soft = meta("soft");
    expect(mergeAppVersionMeta(null, soft)).toBe(soft);
    expect(mergeAppVersionMeta(meta("none"), soft)).toBe(soft);
  });

  it("escalates soft to hard", () => {
    const hard = meta("hard", "2.1.0");
    expect(mergeAppVersionMeta(meta("soft"), hard)).toBe(hard);
  });

  it("keeps an earlier hard flag over a later soft one", () => {
    const hard = meta("hard");
    expect(mergeAppVersionMeta(hard, meta("soft", "2.1.0"))).toBe(hard);
  });

  it("prefers the newer meta at the same level", () => {
    const newer = meta("soft", "2.2.0");
    expect(mergeAppVersionMeta(meta("soft", "2.1.0"), newer)).toBe(newer);
  });
});
