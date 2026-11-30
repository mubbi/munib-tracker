import { OFFICIAL_IOS_APP_STORE_ID } from "@munib-tracker/shared/constants";
import { afterEach, describe, expect, it, vi } from "vitest";

/** `lib/site.ts` reads its env at import time: re-import it with the given env. */
async function loadSite(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import("./site");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("site URLs from the environment", () => {
  it("strips a trailing slash from the configured origins", async () => {
    const site = await loadSite({
      NEXT_PUBLIC_SITE_URL: "https://preview.munib.test/",
      NEXT_PUBLIC_PRODUCT_APP_URL: "https://app.munib.test/",
    });
    expect(site.SITE_URL).toBe("https://preview.munib.test");
    expect(site.PRODUCT_APP_URL).toBe("https://app.munib.test");
    expect(site.isProductAppHref("https://app.munib.test/quran")).toBe(true);
    expect(site.isProductAppHref("https://app.munib.test?x=1")).toBe(true);
    expect(site.isProductAppHref("https://app.munib.test")).toBe(true);
  });

  it("falls back to the bare app URL when it is configured empty", async () => {
    const site = await loadSite({ NEXT_PUBLIC_PRODUCT_APP_URL: "" });
    expect(site.productAppUrl("en")).toBe("");
    expect(site.productAppUrl("ar")).toBe("/ar");
  });
});

describe("webAppUrl", () => {
  it("returns the plain app URL without a campaign", async () => {
    const site = await loadSite({ NEXT_PUBLIC_PRODUCT_APP_URL: undefined });
    expect(site.webAppUrl("ar", "/zakat")).toBe("https://my.munibtracker.app/ar/zakat");
  });

  it("adds a slash before the query on the bare origin and skips an empty content tag", async () => {
    const site = await loadSite({ NEXT_PUBLIC_PRODUCT_APP_URL: undefined });
    expect(site.webAppUrl("en", "/", { placement: "header" })).toBe(
      "https://my.munibtracker.app/?utm_source=munibtracker.app&utm_medium=referral&utm_campaign=header",
    );
    expect(site.webAppUrl("en", "/zakat?x=1", { placement: "hero", content: "zakat" })).toBe(
      "https://my.munibtracker.app/zakat?x=1&utm_source=munibtracker.app&utm_medium=referral&utm_campaign=hero&utm_content=zakat",
    );
  });

  it("keeps a locale-prefixed content link's own locale, query and hash", async () => {
    const site = await loadSite({ NEXT_PUBLIC_PRODUCT_APP_URL: undefined });
    expect(site.contentAppUrl("https://my.munibtracker.app/ar?x=1#top", "ur")).toBe(
      "https://my.munibtracker.app/ar?x=1&utm_source=munibtracker.app&utm_medium=referral&utm_campaign=content_link&utm_content=home#top",
    );
  });
});

describe("App Store campaign tokens", () => {
  it("tags App Store links with pt/ct/mt when a provider token is set", async () => {
    const site = await loadSite({ NEXT_PUBLIC_APPLE_PROVIDER_TOKEN: "  123456  " });
    const { ios } = site.storeUrls("en", { placement: "feature_hero", content: "qibla-finder" });
    const url = new URL(ios);
    expect(url.pathname).toBe(`/app/id${OFFICIAL_IOS_APP_STORE_ID}`);
    expect(url.searchParams.get("pt")).toBe("123456");
    expect(url.searchParams.get("ct")).toBe("feature_hero-qibla-finder");
    expect(url.searchParams.get("mt")).toBe("8");
  });

  it("uses the placement alone and caps the campaign name at 40 characters", async () => {
    const site = await loadSite({ NEXT_PUBLIC_APPLE_PROVIDER_TOKEN: "999" });
    expect(
      new URL(site.storeUrls("ar", { placement: "download" }).ios).searchParams.get("ct"),
    ).toBe("download");
    const long = site.storeUrls("en", {
      placement: "a_very_long_placement_name",
      content: "and-an-even-longer-feature-slug",
    });
    const ct = new URL(long.ios).searchParams.get("ct");
    expect(ct).toHaveLength(40);
    expect(ct).toBe("a_very_long_placement_name-and-an-even-l");
  });
});
