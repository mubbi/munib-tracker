import { ayahVerdicts, classifyVerdict, type EngineVerdict } from "./zipformer-verdicts";

const verdict = (
  word: number,
  state: EngineVerdict["state"],
  heardRatio = 1,
  ayah = 5,
): EngineVerdict => ({ surah: 2, ayah, word, state, heardRatio });

describe("classifyVerdict", () => {
  it("maps the engine's states onto what the learner is told", () => {
    expect(classifyVerdict(verdict(0, "ok"))).toBe("heard");
    expect(classifyVerdict(verdict(0, "wrong"))).toBe("wrong");
    expect(classifyVerdict(verdict(0, "skipped"))).toBe("skipped");
    expect(classifyVerdict(verdict(0, "pending"))).toBeNull();
  });

  it("treats an unsure word with dropped sounds as heard (stopping on a word)", () => {
    expect(classifyVerdict(verdict(0, "unsure", 0.7))).toBe("heard");
  });

  it("keeps an unsure word with all its sounds, but different ones, as not sure", () => {
    expect(classifyVerdict(verdict(0, "unsure", 1))).toBe("unsure");
    expect(classifyVerdict(verdict(0, "unsure", 1.2))).toBe("unsure");
  });
});

describe("ayahVerdicts", () => {
  const all = [
    verdict(0, "ok"),
    verdict(1, "wrong"),
    verdict(2, "unsure", 1.1),
    verdict(3, "pending"),
    verdict(0, "skipped", 1, 6),
  ];

  it("keeps the take's ayah only and drops unjudged words", () => {
    expect([...ayahVerdicts(all, 2, 5)]).toEqual([
      [0, "heard"],
      [1, "wrong"],
      [2, "unsure"],
    ]);
  });

  it("leaves out the word the reciter is on and those after it", () => {
    expect([...ayahVerdicts(all, 2, 5, 1)]).toEqual([[0, "heard"]]);
  });
});
