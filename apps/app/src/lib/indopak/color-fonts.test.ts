import { setPlatform, usePlatform } from "@/test-support/platform";

import { canDrawTajweedMushaf, deviceColorFontFormats, tajweedFontFormat } from "./color-fonts";

describe("color glyph fonts per device", () => {
  describe("iOS", () => {
    usePlatform({ OS: "ios" });

    it("draws OpenType-SVG, not COLRv1", () => {
      expect(deviceColorFontFormats()).toEqual(["ot-svg"]);
      expect(tajweedFontFormat(["colrv1", "ot-svg"])).toBe("ot-svg");
      expect(tajweedFontFormat(["colrv1"])).toBeNull();
    });
  });

  describe("Android", () => {
    it.each([
      [33, ["colrv1"], true],
      [34, ["colrv1"], true],
      [32, [], false],
      [29, [], false],
    ])("API %i draws %j", (Version, formats, offered) => {
      const restore = setPlatform({ OS: "android", Version });
      try {
        expect(deviceColorFontFormats()).toEqual(formats);
        expect(canDrawTajweedMushaf()).toBe(offered);
      } finally {
        restore();
      }
    });
  });

  describe("other platforms", () => {
    usePlatform({ OS: "windows" });

    it("offers no color format where no color glyph support is known", () => {
      expect(deviceColorFontFormats()).toEqual([]);
      expect(tajweedFontFormat(["colrv1", "ot-svg"])).toBeNull();
    });
  });

  describe("web", () => {
    usePlatform({ OS: "web" });
    const supports = (tech: string[]) =>
      jest
        .spyOn(CSS, "supports")
        .mockImplementation(((query: string) =>
          tech.some((t) => query.includes(t))) as typeof CSS.supports);

    beforeAll(() => {
      // jsdom-less env: give the suite a CSS object to spy on.
      globalThis.CSS ??= { supports: () => false } as unknown as typeof CSS;
    });
    afterEach(() => jest.restoreAllMocks());

    it("asks the browser (Chromium / Firefox: COLRv1)", () => {
      supports(["COLRv1"]);
      expect(deviceColorFontFormats()).toEqual(["colrv1"]);
    });

    it("asks the browser (Safari: OpenType-SVG)", () => {
      supports(["color-SVG"]);
      expect(tajweedFontFormat(["colrv1", "ot-svg"])).toBe("ot-svg");
    });

    it("offers nothing when the browser draws neither", () => {
      supports([]);
      expect(canDrawTajweedMushaf()).toBe(false);
    });
  });
});
