import { getZikrById } from "@munib-tracker/shared/content/zikr";

import { sourcesForPrayer, zikrTarget, zikrVirtue } from "./zikr-count-key";

describe("zikrVirtue", () => {
  const item = {
    virtues: "After every salah.",
    prayerVirtues: { fajr: "Three times after Fajr." },
  };

  it("uses the per-salah reason when there is one", () => {
    expect(zikrVirtue(item, "fajr")).toBe("Three times after Fajr.");
  });

  it("falls back to the general virtue for other salah or no salah", () => {
    expect(zikrVirtue(item, "isha")).toBe("After every salah.");
    expect(zikrVirtue(item)).toBe("After every salah.");
  });

  it("returns undefined for a blank virtue", () => {
    expect(zikrVirtue({ virtues: "  " })).toBeUndefined();
  });
});

describe("sourcesForPrayer", () => {
  const sources = [
    { ref: "every salah" },
    { ref: "fajr+maghrib", prayers: ["fajr", "maghrib"] as const },
  ].map((s) => ({ ...s, prayers: s.prayers ? [...s.prayers] : undefined }));

  it("keeps untagged sources and those tagged for the salah", () => {
    expect(sourcesForPrayer(sources, "maghrib").map((s) => s.ref)).toEqual([
      "every salah",
      "fajr+maghrib",
    ]);
    expect(sourcesForPrayer(sources, "isha").map((s) => s.ref)).toEqual(["every salah"]);
  });

  it("keeps every source when no salah is given", () => {
    expect(sourcesForPrayer(sources)).toHaveLength(2);
  });
});

describe("after-salah Quls content", () => {
  it.each(["after_prayer-al-ikhlas", "after_prayer-al-falaq", "after_prayer-an-nas"])(
    "%s: once with the every-salah reason after Isha, ×3 with the morning/evening reason after Fajr",
    (id) => {
      const item = getZikrById(id);
      expect(item).toBeDefined();
      if (!item) return;
      expect(zikrTarget(item, "isha")).toBe(1);
      expect(zikrVirtue(item, "isha")).not.toMatch(/Fajr|Maghrib|Tirmidhi 3575/);
      expect(zikrTarget(item, "fajr")).toBe(3);
      expect(zikrVirtue(item, "fajr")).toMatch(/Tirmidhi 3575/);
      expect(zikrVirtue(item, "maghrib")).toMatch(/Tirmidhi 3575/);
    },
  );
});
