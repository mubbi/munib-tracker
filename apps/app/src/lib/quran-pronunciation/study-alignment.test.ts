import { corpusIndex, expectedAyah } from "./ayah-tokens";
import { alignStudyToExpected } from "./study-alignment";

// Shape of the model's corpus: a surah's first ayah carries the basmala.
const CORPUS = corpusIndex([
  { surah: 1, ayah: 1, text_clean: "بسم الله الرحمن الرحيم" },
  { surah: 112, ayah: 1, text_clean: "بسم الله الرحمن الرحيم قل هو الله احد" },
  { surah: 55, ayah: 1, text_clean: "بسم الله الرحمن الرحيم الرحمن" },
  { surah: 112, ayah: 2, text_clean: "الله الصمد" },
]);

function align(surah: number, ayah: number, study: string[]) {
  const expected = expectedAyah(surah, ayah, CORPUS);
  if (!expected) throw new Error("no ayah");
  return alignStudyToExpected(study.join(" "), study, expected);
}

describe("alignStudyToExpected", () => {
  it("maps a first ayah's words past the basmala, even a word the basmala also has", () => {
    // 112:1 — "ٱللَّهُ" must map to engine word 6, not the basmala's word 1.
    const out = align(112, 1, ["قُلْ", "هُوَ", "ٱللَّهُ", "أَحَدٌ"]);
    expect(out.studyToEngine).toEqual([[4], [5], [6], [7]]);
    expect(out.engineToStudy).toEqual([[], [], [], [], [0], [1], [2], [3]]);
  });

  it("maps a one-word first ayah that repeats a basmala word", () => {
    expect(align(55, 1, ["ٱلرَّحْمَٰنُ"]).studyToEngine).toEqual([[4]]);
  });

  it("is the plain alignment when no word is optional", () => {
    expect(align(112, 2, ["ٱللَّهُ", "ٱلصَّمَدُ"]).studyToEngine).toEqual([[0], [1]]);
    // 1:1 IS the basmala: nothing optional.
    expect(align(1, 1, ["بِسْمِ", "ٱللَّهِ", "ٱلرَّحْمَٰنِ", "ٱلرَّحِيمِ"]).studyToEngine).toEqual([
      [0],
      [1],
      [2],
      [3],
    ]);
  });
});
