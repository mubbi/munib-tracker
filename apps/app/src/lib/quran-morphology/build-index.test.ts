import { foldArabicWord } from "@/lib/quran-companion/align-words";
import {
  buildFixtureIndex,
  FIXTURE_SOURCE_HASH,
  loadBundledSurahArabic,
  readQacFixture,
} from "@/test-support/quran-morphology";
import { buckwalterToArabic } from "./buckwalter";
import {
  buildRootIndex,
  decodeAlignment,
  encodeAlignment,
  isRootIndexCurrent,
  ROOT_INDEX_VERSION,
} from "./build-index";
import { decodeLocations, packLocation } from "./codec";

describe("buildRootIndex (fixture: Al-Fatiha + Al-Baqarah 1–5)", () => {
  it("groups occurrences by root → lemma, packed", async () => {
    const index = await buildFixtureIndex();
    expect(Object.keys(index.roots.rHm).sort()).toEqual(["r~aHiym", "r~aHoma`n"]);
    expect(decodeLocations(index.roots.rHm["r~aHoma`n"])).toEqual([
      packLocation(1, 1, 3),
      packLocation(1, 3, 1),
    ]);
    expect(index.counts.rHm).toBe(4);
  });

  it("indexes whole-word forms (folded) and marks rootless words", async () => {
    const index = await buildFixtureIndex();
    expect(index.forms[foldArabicWord(buckwalterToArabic("{lr~aHoma`ni"))]).toBe("rHm");
    expect(index.forms[foldArabicWord(buckwalterToArabic("humu"))]).toBe("");
  });

  it("aligns every fixture word one-to-one (no recorded exceptions)", async () => {
    const index = await buildFixtureIndex();
    expect(index.align).toEqual({});
    expect(index.stats).toMatchObject({ ayahs: 12, unalignedWords: 0, adjustedAyahs: 0 });
  });

  it("records the known joins and splits (2:72, 15:7, 37:164) without losing a word", async () => {
    const index = await buildFixtureIndex("qac-join-split-excerpt.txt");
    expect(Object.keys(index.align).sort()).toEqual(["15:7", "2:72", "37:164"]);
    // 15:7: corpus words 1 and 2 (law + maA) are one bundled word.
    expect(decodeAlignment(index.align["15:7"]).slice(0, 3)).toEqual([[0], [0], [1]]);
    // 2:72: corpus word 4 covers bundled words 4 and 5.
    expect(decodeAlignment(index.align["2:72"])[3]).toEqual([3, 4]);
    expect(index.stats.unalignedWords).toBe(0);
  });

  it("yields between chunks and reports progress", async () => {
    const yieldToUi = jest.fn(async () => {});
    const onProgress = jest.fn();
    await buildRootIndex(readQacFixture(), {
      sourceHash: FIXTURE_SOURCE_HASH,
      loadSurahArabic: loadBundledSurahArabic,
      chunkLines: 20,
      yieldToUi,
      onProgress,
    });
    expect(yieldToUi.mock.calls.length).toBeGreaterThan(5);
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "parse", done: expect.any(Number) }),
    );
  });

  it("is current only for the same source hash and index version", async () => {
    const index = await buildFixtureIndex();
    expect(index.v).toBe(ROOT_INDEX_VERSION);
    expect(isRootIndexCurrent(index, FIXTURE_SOURCE_HASH)).toBe(true);
    expect(isRootIndexCurrent(index, "other")).toBe(false);
    expect(isRootIndexCurrent({ ...index, v: ROOT_INDEX_VERSION + 1 }, FIXTURE_SOURCE_HASH)).toBe(
      false,
    );
    expect(isRootIndexCurrent(null, FIXTURE_SOURCE_HASH)).toBe(false);
  });

  it("round-trips the alignment encoding", () => {
    const mapping = [[0], [0], [1, 2], []];
    expect(decodeAlignment(encodeAlignment(mapping))).toEqual(mapping);
  });
});

describe("buildRootIndex (synthetic rows)", () => {
  /** One stem row per word: `(s:a:w:1)\tFORM\tN\tSTEM|…`. */
  const row = (loc: string, form: string, features = "") =>
    `(${loc}:1)\t${form}\tN\tSTEM${features ? `|${features}` : ""}`;

  const build = (lines: string[], arabic: Record<number, Record<string, string>>) =>
    buildRootIndex(lines.join("\n"), {
      sourceHash: "synthetic",
      loadSurahArabic: (surah) => arabic[surah] ?? {},
    });

  it("returns an empty index for text without data rows", async () => {
    const index = await build(["# notice only", ""], {});
    expect(index.stats).toEqual({
      words: 0,
      occurrences: 0,
      roots: 0,
      lemmas: 0,
      ayahs: 0,
      adjustedAyahs: 0,
      unalignedWords: 0,
    });
    expect(index.roots).toEqual({});
    expect(index.forms).toEqual({});
  });

  it("leaves every word unaligned when the bundled ayah is missing", async () => {
    const index = await build([row("1:1:1", "ktb", "ROOT:ktb|LEM:katab")], {});
    expect(index.align).toEqual({ "1:1": "" });
    expect(index.stats).toMatchObject({ ayahs: 1, unalignedWords: 1, adjustedAyahs: 0 });
  });

  it("files a stem without a lemma under the empty lemma", async () => {
    const index = await build([row("1:1:1", "ktb", "ROOT:ktb")], { 1: { "1": "كتب" } });
    expect(Object.keys(index.roots.ktb)).toEqual([""]);
    expect(index.counts.ktb).toBe(1);
  });

  it("keeps words whose form folds to nothing out of the form index", async () => {
    const index = await build([row("1:1:1", "", "ROOT:ktb|LEM:katab")], { 1: { "1": "كتب" } });
    expect(index.forms).toEqual({});
    expect(index.counts.ktb).toBe(1);
    expect(index.stats.words).toBe(1);
  });

  it("records a shifted one-to-one mapping as an adjustment", async () => {
    // Corpus "كتب علم قرأ" against bundled "قال كتب علم": the first corpus word lands on study word 1.
    const index = await build([row("1:1:1", "ktb"), row("1:1:2", "Elm"), row("1:1:3", "qr>")], {
      1: { "1": "قال كتب علم" },
    });
    expect(decodeAlignment(index.align["1:1"])).toEqual([[1], [2], []]);
    expect(index.stats).toMatchObject({ unalignedWords: 1, adjustedAyahs: 0 });
  });
});
