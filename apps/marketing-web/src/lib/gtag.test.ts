import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAnalyticsFromCookiePreferences,
  contentGroup,
  ensureGtag,
  getGaMeasurementId,
  isGoogleAnalyticsConfigured,
  isGoogleAnalyticsReady,
  pageViewPath,
  trackGtagEvent,
  trackGtagPageView,
} from "./gtag";

type BrowserGtagGlobal = typeof globalThis & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

function resetGtagGlobal(): void {
  const g = globalThis as BrowserGtagGlobal;
  delete g.gtag;
  delete g.dataLayer;
}

describe("gtag", () => {
  const originalGaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

  beforeEach(() => {
    resetGtagGlobal();
  });

  afterEach(() => {
    resetGtagGlobal();
    if (originalGaId === undefined) {
      delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
    } else {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = originalGaId;
    }
  });

  describe("getGaMeasurementId", () => {
    it("returns null when env is an empty string", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "";
      expect(getGaMeasurementId()).toBeNull();
    });

    it("returns null when env is unset or whitespace only", () => {
      delete process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
      expect(getGaMeasurementId()).toBeNull();

      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "   ";
      expect(getGaMeasurementId()).toBeNull();
    });

    it("returns a trimmed measurement id", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "  G-ABC123  ";
      expect(getGaMeasurementId()).toBe("G-ABC123");
    });

    it.each(["G-1'});alert(1);//", "UA-12345-1", "G-", "G-ABC 123", "</script>"])(
      "rejects a malformed measurement id %j",
      (value) => {
        process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = value;
        expect(getGaMeasurementId()).toBeNull();
      },
    );
  });

  describe("isGoogleAnalyticsConfigured", () => {
    it("is false without a measurement id", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "";
      expect(isGoogleAnalyticsConfigured()).toBe(false);
    });

    it("is true when a measurement id is set", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      expect(isGoogleAnalyticsConfigured()).toBe(true);
    });
  });

  describe("ensureGtag", () => {
    it("creates dataLayer and a gtag shim", () => {
      const gtag = ensureGtag();
      expect(gtag).toBeTypeOf("function");

      const g = globalThis as BrowserGtagGlobal;
      expect(g.dataLayer).toEqual([]);

      expect(gtag).toBeDefined();
      gtag?.("event", "test");
      expect(g.dataLayer?.length).toBeGreaterThan(0);
    });
  });

  describe("applyAnalyticsFromCookiePreferences", () => {
    it("pushes consent update to gtag", () => {
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      applyAnalyticsFromCookiePreferences({ essential: true, analytics: true });
      expect(gtagSpy).toHaveBeenCalledWith("consent", "update", {
        analytics_storage: "granted",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });

      gtagSpy.mockClear();
      applyAnalyticsFromCookiePreferences({ essential: true, analytics: false });
      expect(gtagSpy).toHaveBeenCalledWith("consent", "update", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
    });
  });

  describe("trackGtagEvent", () => {
    it("no-ops when measurement id is empty", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      trackGtagEvent("download_click", { platform: "ios" });
      expect(gtagSpy).not.toHaveBeenCalled();
    });

    it("calls gtag with cleaned params when measurement id is set", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      trackGtagEvent("cta_click", { cta: "get_app", placement: undefined, page: "home" });
      expect(gtagSpy).toHaveBeenCalledWith("event", "cta_click", {
        cta: "get_app",
        page: "home",
      });
    });
  });

  describe("trackGtagPageView", () => {
    it("no-ops when measurement id is empty", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      trackGtagPageView("/features");
      expect(gtagSpy).not.toHaveBeenCalled();
    });

    it("calls gtag page_view and config when measurement id is set", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      trackGtagPageView("/download", "Download");
      expect(gtagSpy).toHaveBeenCalledWith("event", "page_view", {
        page_path: "/download",
        page_title: "Download",
        page_location: expect.any(String),
      });
      expect(gtagSpy).toHaveBeenCalledWith("config", "G-TEST", { page_path: "/download" });
    });
  });

  describe("page views never carry the query string or hash", () => {
    it("strips ?query and #hash from page_path and page_location", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;

      trackGtagPageView("/en/features/hadith?token=secret&utm_source=x#section-2", "Hadith");
      const params = gtagSpy.mock.calls.find((c) => c[1] === "page_view")?.[2] as {
        page_path: string;
        page_location: string;
      };
      expect(params.page_path).toBe("/en/features/hadith");
      expect(params.page_location).not.toMatch(/[?#]/);
      expect(params.page_location.endsWith("/en/features/hadith")).toBe(true);
      expect(gtagSpy).toHaveBeenCalledWith("config", "G-TEST", {
        page_path: "/en/features/hadith",
      });
    });

    it.each([
      ["/a?b=1", "/a"],
      ["/a#h", "/a"],
      ["/a?b=1#h", "/a"],
      ["/a", "/a"],
      ["/a#h?b=1", "/a"],
      ["/en/contact?email=a%40example.com&token=abc", "/en/contact"],
      ["?token=abc", ""],
      ["#access_token=abc", ""],
      ["", ""],
    ])("pageViewPath(%s) -> %s", (input, out) => {
      expect(pageViewPath(input)).toBe(out);
    });
  });

  describe("isGoogleAnalyticsReady", () => {
    it.each([
      ["no measurement id", "", true, false],
      ["no gtag runtime", "G-TEST", false, false],
      ["id and runtime", "G-TEST", true, true],
    ])("is correct with %s", (_label, id, hasGtag, expected) => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = id;
      if (hasGtag) (globalThis as BrowserGtagGlobal).gtag = vi.fn();
      expect(isGoogleAnalyticsReady()).toBe(expected);
    });
  });

  describe("ensureGtag reuse", () => {
    it("returns the existing gtag runtime instead of replacing it", () => {
      const existing = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = existing;
      expect(ensureGtag()).toBe(existing);
    });
  });

  describe("event defaults", () => {
    it("sends an empty param bag when no params are passed", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;
      trackGtagEvent("ping");
      expect(gtagSpy).toHaveBeenCalledWith("event", "ping", {});
    });

    it("falls back to the document title for page views", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      document.title = "Doc title";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;
      trackGtagPageView("/");
      expect(gtagSpy).toHaveBeenCalledWith(
        "event",
        "page_view",
        expect.objectContaining({ page_title: "Doc title" }),
      );
    });
  });

  describe("contentGroup", () => {
    it.each([
      ["/", "home", ""],
      ["/en", "home", "en"],
      ["/en/features", "features_hub", "en"],
      ["/en/features/qibla-finder", "feature", "en"],
      ["/ar/compare", "compare_hub", "ar"],
      ["/ar/compare/muslim-pro", "comparison", "ar"],
      ["/ur/for", "audience_hub", "ur"],
      ["/ur/for/reverts", "audience", "ur"],
      ["/en/resources/salah", "guides_hub", "en"],
      ["/en/resources/salah/how-to-pray", "guide", "en"],
      ["/en/privacy-policy?ref=x", "privacy_policy", "en"],
      ["/sitemap/x", "x", ""],
    ])("%s -> %s (%s)", (path, content_group, page_language) => {
      expect(contentGroup(path)).toEqual({ content_group, page_language });
    });
  });

  describe("without browser globals", () => {
    it("omits page_title and page_location when document and location are missing", () => {
      process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID = "G-TEST";
      const gtagSpy = vi.fn();
      (globalThis as BrowserGtagGlobal).gtag = gtagSpy;
      vi.stubGlobal("document", undefined);
      vi.stubGlobal("location", undefined);
      try {
        trackGtagPageView("/en/faq");
      } finally {
        vi.unstubAllGlobals();
      }
      expect(gtagSpy).toHaveBeenCalledWith("event", "page_view", {
        page_path: "/en/faq",
        page_title: undefined,
        page_location: undefined,
      });
    });

    it("returns no gtag runtime and skips consent when there is no global object", () => {
      const realGlobal = globalThis;
      const spy = vi.fn();
      (realGlobal as BrowserGtagGlobal).gtag = spy;
      Object.defineProperty(realGlobal, "globalThis", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      let runtime: unknown;
      try {
        runtime = ensureGtag();
        applyAnalyticsFromCookiePreferences({ essential: true, analytics: true });
      } finally {
        Object.defineProperty(realGlobal, "globalThis", {
          configurable: true,
          writable: true,
          value: realGlobal,
        });
      }
      expect(runtime).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });
  });
});
