import { parseTanzilText } from "@/lib/indopak/imlaei";
import { buildTanzilText } from "@/test-support/fixtures/quran";

describe("parseTanzilText", () => {
  const text = parseTanzilText(buildTanzilText());

  it("reads every ayah by surah:ayah and skips the copyright block", () => {
    expect(text.size).toBe(6236);
    expect(text.get("2:2")).toBe("t2_2");
    expect(text.get("114:6")).toBe("t114_6");
  });

  it("leaves the basmala to the surah header, as the Uthmani text does", () => {
    expect(text.get("2:1")).toBe("t2_1");
    expect(text.get("114:1")).toBe("t114_1");
    // Al-Fatiha's first ayah is the basmala; At-Tawbah has none.
    expect(text.get("1:1")).toBe("BASMALA");
    expect(text.get("9:1")).toBe("t9_1");
  });

  it("refuses a file that is not the whole Qur'an", () => {
    expect(() => parseTanzilText(buildTanzilText({ ayahCount: 6000 }))).toThrow(
      "expected 6236 ayahs, found 6000",
    );
  });
});
