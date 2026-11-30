import { buildZikrItem } from "@/test-support/fixtures/zikr";

import { deriveSeasonalZikr } from "./seasonal-zikr";

describe("deriveSeasonalZikr (Dhul-Hijjah counters)", () => {
  const takbir = buildZikrItem({ id: "after_prayer-takbir", categoryId: "after_prayer" });

  it("copies the source item under the seasonal id with its own target", () => {
    expect(deriveSeasonalZikr("dhul_hijjah-takbir", [takbir])).toEqual({
      ...takbir,
      id: "dhul_hijjah-takbir",
      categoryId: "anytime",
      targetCount: 100,
    });
  });

  it("returns undefined for an id that isn't seasonal", () => {
    expect(deriveSeasonalZikr("after_prayer-takbir", [takbir])).toBeUndefined();
  });

  it("returns undefined when the source item isn't in the corpus", () => {
    expect(deriveSeasonalZikr("dhul_hijjah-tahlil", [takbir])).toBeUndefined();
  });
});
