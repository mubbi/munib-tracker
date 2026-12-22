import { MUSHAF_LAYOUT_IDS } from "@munib-tracker/shared/constants";

import { setPlatform } from "@/test-support/platform";

import { asOfferedPackLayout, offeredMushafLayouts } from "./offered-layouts";

const PACK_URL = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
const hostPack = (url: string | undefined) => {
  if (url === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
  else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = url;
};
afterEach(() => hostPack(PACK_URL));

describe("offeredMushafLayouts", () => {
  it("offers only the bundled Madani print without a hosted pack", () => {
    hostPack(undefined);
    expect(offeredMushafLayouts()).toEqual(["madani-15"]);
    expect(asOfferedPackLayout("indopak-15")).toBeNull();
  });

  it("offers every print where color fonts draw (Jest runs as iOS)", () => {
    hostPack("https://cdn.jsdelivr.net/gh/o/r@v1");
    expect(offeredMushafLayouts()).toEqual(MUSHAF_LAYOUT_IDS);
  });

  it("leaves the tajweed print out where color fonts don't draw", () => {
    hostPack("https://cdn.jsdelivr.net/gh/o/r@v1");
    const restore = setPlatform({ OS: "android", Version: 31 });
    try {
      expect(offeredMushafLayouts()).not.toContain("madani-v4-tajweed");
      expect(offeredMushafLayouts()).toContain("indopak-9");
      expect(asOfferedPackLayout("madani-v4-tajweed")).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("asOfferedPackLayout", () => {
  it("returns pack prints only, never the bundled one or an unknown id", () => {
    hostPack("https://cdn.jsdelivr.net/gh/o/r@v1");
    expect(asOfferedPackLayout("madani-v1")).toBe("madani-v1");
    expect(asOfferedPackLayout("madani-15")).toBeNull();
    expect(asOfferedPackLayout("indopak-99")).toBeNull();
    expect(asOfferedPackLayout(undefined)).toBeNull();
  });
});
