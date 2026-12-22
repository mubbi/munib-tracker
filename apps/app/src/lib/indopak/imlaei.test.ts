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

  it("hides a basmala vowelled differently, and keeps the ayah after it as written", () => {
    const basmala = "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ";
    const raw = buildTanzilText()
      .replaceAll("BASMALA", basmala)
      // A shadda on the first letter (as some prints set it after an assimilated ending).
      .replace("95|1|بِسْمِ", "95|1|بِّسْمِ")
      // Starts like the basmala but isn't one: left whole.
      .replace(`96|1|${basmala} t96_1`, "96|1|بِسْمِ رَبِّكَ  t96_1");
    const parsed = parseTanzilText(raw);
    expect(parsed.get("1:1")).toBe(basmala);
    expect(parsed.get("2:1")).toBe("t2_1");
    expect(parsed.get("95:1")).toBe("t95_1");
    expect(parsed.get("96:1")).toBe("بِسْمِ رَبِّكَ  t96_1");
  });

  it("skips lines that are not surah|ayah|text records", () => {
    const parsed = parseTanzilText(`${buildTanzilText()}\nnot a record\n12|only-one-bar\r\n`);
    expect(parsed.size).toBe(6236);
    expect(parsed.get("12:1")).toBe("t12_1");
  });

  it("keeps a first ayah that is only the basmala (nothing would be left to show)", () => {
    const parsed = parseTanzilText(buildTanzilText().replace("3|1|BASMALA t3_1", "3|1|BASMALA "));
    expect(parsed.get("3:1")).toBe("BASMALA ");
  });

  it("strips nothing when Al-Fatiha's basmala or a surah's first ayah is missing", () => {
    // Swapped for other keys so the ayah count still adds up.
    const noFatiha = parseTanzilText(buildTanzilText().replace("1|1|BASMALA", "0|1|x"));
    expect(noFatiha.get("1:1")).toBeUndefined();
    expect(noFatiha.get("2:1")).toBe("BASMALA t2_1");
    const noSurahStart = parseTanzilText(buildTanzilText().replace("4|1|BASMALA t4_1", "0|2|x"));
    expect(noSurahStart.get("4:1")).toBeUndefined();
    expect(noSurahStart.get("5:1")).toBe("t5_1");
  });

  it("refuses a file that is not the whole Qur'an", () => {
    expect(() => parseTanzilText(buildTanzilText({ ayahCount: 6000 }))).toThrow(
      "expected 6236 ayahs, found 6000",
    );
  });
});
