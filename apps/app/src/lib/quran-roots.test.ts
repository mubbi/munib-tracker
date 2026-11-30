import { buckwalterToArabic, rootToArabic } from "@/lib/quran-morphology/buckwalter";
import type { RootIndex } from "@/lib/quran-morphology/build-index";
import { encodeLocations, packLocation } from "@/lib/quran-morphology/codec";
import { buildFixtureIndex } from "@/test-support/quran-morphology";

import {
  buildAyahSnippet,
  buildSurahWordRoots,
  createRootSuggestionIndex,
  getRootOccurrences,
  lemmaCount,
  listRoots,
  lookupRoots,
  parseRootQuery,
  rootCount,
  searchRoots,
  studyWordIndexes,
  suggestRoots,
} from "./quran-roots";

const cp = (...codes: number[]) => String.fromCodePoint(...codes);
// Root letters typed by a user are built from code points / the mapping table.
const spaced = rootToArabic("rHm");
const compact = spaced.replace(/ /g, "");

let index: RootIndex;
beforeAll(async () => {
  index = await buildFixtureIndex();
});

describe("parseRootQuery", () => {
  it.each([
    ["spaced Arabic", spaced],
    ["hyphenated Arabic", spaced.replace(/ /g, "-")],
    ["Arabic with harakat", `${cp(0x631, 0x64e)} ${cp(0x62d, 0x650)} ${cp(0x645, 0x652)}`],
  ])("reads %s as one root", (_label, input) => {
    expect(parseRootQuery(input)).toMatchObject({
      kind: "root",
      candidates: ["rHm"],
      script: "arabic",
    });
  });

  it("treats unseparated Arabic as a root that may also be a word", () => {
    expect(parseRootQuery(compact)).toMatchObject({
      kind: "root",
      candidates: ["rHm"],
      word: expect.any(String),
    });
  });

  it.each([cp(0x623), cp(0x625), cp(0x621), cp(0x622)])(
    "folds hamza form %s to the dataset convention",
    (hamza) => {
      expect(parseRootQuery(`${hamza} ${cp(0x645)} ${cp(0x646)}`)).toMatchObject({
        candidates: ["Amn"],
      });
    },
  );

  it("folds alif maqsura to y", () => {
    expect(parseRootQuery(`${cp(0x647)} ${cp(0x62f)} ${cp(0x649)}`)).toMatchObject({
      candidates: ["hdy"],
    });
  });

  it("reads Buckwalter literally (case-sensitive)", () => {
    expect(parseRootQuery("rHm")).toEqual({ kind: "root", candidates: ["rHm"], script: "latin" });
  });

  it("returns several candidates for ambiguous Latin", () => {
    const query = parseRootQuery("r-h-m");
    expect(query.kind).toBe("root");
    if (query.kind !== "root") return;
    expect(query.candidates).toEqual(expect.arrayContaining(["rHm", "rhm"]));
    expect(parseRootQuery("ktb")).toMatchObject({ candidates: expect.arrayContaining(["ktb"]) });
    expect(parseRootQuery("shkr")).toMatchObject({ candidates: expect.arrayContaining(["$kr"]) });
  });

  it("treats long Arabic input as a whole word and blank input as empty", () => {
    expect(parseRootQuery(buckwalterToArabic("{lr~aHoma`ni")).kind).toBe("word");
    expect(parseRootQuery("   ")).toEqual({ kind: "empty" });
  });
});

describe("lookupRoots", () => {
  it("matches a root exactly", () => {
    expect(searchRoots(index, spaced)).toEqual({ kind: "roots", roots: ["rHm"], via: "root" });
  });

  it("filters ambiguous Latin candidates to roots that exist", () => {
    expect(searchRoots(index, "r-h-m")).toEqual({ kind: "roots", roots: ["rHm"], via: "root" });
  });

  it("finds a root through a whole word", () => {
    expect(searchRoots(index, buckwalterToArabic("{lr~aHiymi"))).toEqual({
      kind: "roots",
      roots: ["rHm"],
      via: "word",
    });
  });

  it("reports a dataset word without a root as rootless", () => {
    expect(searchRoots(index, buckwalterToArabic("humu"))).toEqual({ kind: "rootless" });
  });

  it("returns none for unknown input (UI offers text search)", () => {
    expect(lookupRoots(index, parseRootQuery("zzq"))).toEqual({ kind: "none" });
  });
});

describe("getRootOccurrences", () => {
  it("groups by lemma with counts and a per-surah distribution", () => {
    const result = getRootOccurrences(index, "rHm");
    expect(result?.total).toBe(4);
    expect(result?.lemmas.map((l) => l.count)).toEqual([2, 2]);
    expect(result?.lemmas[0]).toMatchObject({ lemma: "r~aHiym" });
    expect(result?.lemmas[0].locations[0]).toEqual({ surah: 1, ayah: 1, word: 4 });
    expect(result?.distribution).toEqual([{ surah: 1, count: 4 }]);
    expect(getRootOccurrences(index, "zzz")).toBeNull();
  });
});

describe("word ↔ study alignment", () => {
  it("is the identity for aligned ayahs", () => {
    expect(studyWordIndexes(index, { surah: 1, ayah: 1, word: 3 })).toEqual([2]);
  });

  it("follows a recorded join/split", async () => {
    const joins = await buildFixtureIndex("qac-join-split-excerpt.txt");
    expect(studyWordIndexes(joins, { surah: 15, ayah: 7, word: 2 })).toEqual([0]);
    expect(studyWordIndexes(joins, { surah: 15, ayah: 7, word: 3 })).toEqual([1]);
  });

  it("maps bundled words to roots for the word-by-word chip", () => {
    const roots = buildSurahWordRoots(index, 1);
    expect(roots.get("1:2")).toEqual(["rHm"]);
    expect(roots.get("2:1")).toEqual(["Alh"]);
    expect(roots.get("2:2")).toEqual(["rbb"]);
    expect(roots.has("5:0")).toBe(false); // rootless pronoun
  });
});

describe("suggestRoots", () => {
  it("offers near roots for a root that is not in the data", () => {
    const suggestions = suggestRoots(
      index,
      createRootSuggestionIndex(listRoots(index)),
      `${cp(0x631)} ${cp(0x62d)} ${cp(0x646)}`,
    );
    expect(suggestions).toContain("rHm");
  });
});

describe("parseRootQuery edge cases", () => {
  it("treats separated Arabic with a non-root character as a word", () => {
    // Arabic-Indic digit three is in the Arabic block but is no root letter.
    const query = parseRootQuery(`${cp(0x631)} ${cp(0x62d)} ${cp(0x663)}`);
    expect(query.kind).toBe("word");
  });

  it("is empty for Arabic input made only of marks", () => {
    expect(parseRootQuery(cp(0x64e))).toEqual({ kind: "empty" });
  });

  it.each([
    ["an unknown Latin letter", "rcm"],
    ["a separated unknown letter", "r-c-m"],
    ["too many separated letters", "k-t-b-r-m"],
    ["too many digraphs to segment", "shshshshshshsh"],
  ])("is empty for %s", (_label, input) => {
    expect(parseRootQuery(input)).toEqual({ kind: "empty" });
  });

  it("caps ambiguous Latin candidates at 64", () => {
    const query = parseRootQuery("dh-dh-dh-dh");
    expect(query.kind).toBe("root");
    if (query.kind !== "root") return;
    expect(query.candidates).toHaveLength(64);
    expect(query.candidates[0]).toBe("****");
  });
});

describe("quran-roots on a synthetic index", () => {
  const loc = (surah: number, ayah: number, word: number) => packLocation(surah, ayah, word);
  const synthetic: RootIndex = {
    v: 1,
    sourceHash: "synthetic",
    roots: {
      ktb: {
        katab: encodeLocations([loc(2, 1, 1), loc(1, 1, 1)]),
        kitAb: encodeLocations([loc(2, 1, 2), loc(2, 1, 1)]),
      },
      qwl: { qAl: encodeLocations([loc(2, 1, 1), loc(2, 2, 3)]) },
      Alh: { "": encodeLocations([loc(2, 2, 1)]) },
    },
    // qwl has no count on purpose (treated as 0).
    counts: { ktb: 4, Alh: 1 },
    forms: { two: "qwl,ktb", none: "" },
    align: { "2:2": "0;" },
    stats: {
      words: 0,
      occurrences: 0,
      roots: 3,
      lemmas: 4,
      ayahs: 0,
      adjustedAyahs: 0,
      unalignedWords: 0,
    },
  };

  it("returns none for an empty query or an unknown word", () => {
    expect(lookupRoots(synthetic, { kind: "empty" })).toEqual({ kind: "none" });
    expect(lookupRoots(synthetic, { kind: "word", word: "missing" })).toEqual({ kind: "none" });
  });

  it("orders several roots by occurrence count (unknown counts last)", () => {
    expect(lookupRoots(synthetic, { kind: "word", word: "two" })).toEqual({
      kind: "roots",
      roots: ["ktb", "qwl"],
      via: "word",
    });
    expect(
      lookupRoots(synthetic, { kind: "root", candidates: ["qwl", "Alh", "ktb"], script: "latin" }),
    ).toEqual({ kind: "roots", roots: ["ktb", "Alh", "qwl"], via: "root" });
    expect(
      lookupRoots(synthetic, { kind: "root", candidates: ["Alh", "qwl"], script: "latin" }),
    ).toEqual({ kind: "roots", roots: ["Alh", "qwl"], via: "root" });
  });

  it("falls back to the word when no candidate root exists", () => {
    expect(
      lookupRoots(synthetic, { kind: "root", candidates: ["zzz"], script: "arabic", word: "none" }),
    ).toEqual({ kind: "rootless" });
  });

  it("spreads occurrences over surahs in surah order", () => {
    expect(getRootOccurrences(synthetic, "ktb")?.distribution).toEqual([
      { surah: 1, count: 1 },
      { surah: 2, count: 3 },
    ]);
  });

  it("counts occurrences and lemmas, 0 for unknown roots", () => {
    expect(rootCount(synthetic, "ktb")).toBe(4);
    expect(rootCount(synthetic, "qwl")).toBe(0);
    expect(lemmaCount(synthetic, "ktb")).toBe(2);
    expect(lemmaCount(synthetic, "zzz")).toBe(0);
  });

  it("lists roots most frequent first, missing counts as 0", () => {
    expect(listRoots(synthetic).map(({ root, count }) => [root, count])).toEqual([
      ["ktb", 4],
      ["Alh", 1],
      ["qwl", 0],
    ]);
  });

  it("maps a corpus word past a recorded alignment to no study word", () => {
    expect(studyWordIndexes(synthetic, { surah: 2, ayah: 2, word: 1 })).toEqual([0]);
    expect(studyWordIndexes(synthetic, { surah: 2, ayah: 2, word: 3 })).toEqual([]);
  });

  it("collects every root once per study word for a surah", () => {
    const roots = buildSurahWordRoots(synthetic, 2);
    expect(Object.fromEntries(roots)).toEqual({
      "1:0": ["ktb", "qwl"],
      "1:1": ["ktb"],
      "2:0": ["Alh"],
    });
  });

  it("suggests Latin roots through the fuzzy list and nothing for non-root input", () => {
    const suggestionIndex = createRootSuggestionIndex(listRoots(synthetic));
    expect(suggestRoots(synthetic, suggestionIndex, "ktb")).toContain("ktb");
    expect(suggestRoots(synthetic, suggestionIndex, "   ")).toEqual([]);
    expect(suggestRoots(synthetic, suggestionIndex, buckwalterToArabic("{lr~aHoma`ni"))).toEqual(
      [],
    );
  });
});

describe("buildAyahSnippet", () => {
  const words = ["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9", "w10"];

  it("shows the ayah start without a highlight", () => {
    expect(buildAyahSnippet(words, [])).toEqual({
      before: "",
      match: "",
      after: words.slice(0, 9).join(" "),
      clippedStart: false,
      clippedEnd: true,
    });
    expect(buildAyahSnippet(["a", "b"], [])).toMatchObject({ after: "a b", clippedEnd: false });
  });

  it("windows the highlighted words with a radius", () => {
    expect(buildAyahSnippet(words, [6, 5], 2)).toEqual({
      before: "w3 w4",
      match: "w5 w6",
      after: "w7 w8",
      clippedStart: true,
      clippedEnd: true,
    });
  });

  it("does not clip a window that reaches both ends", () => {
    expect(buildAyahSnippet(["a", "b", "c"], [1])).toEqual({
      before: "a",
      match: "b",
      after: "c",
      clippedStart: false,
      clippedEnd: false,
    });
  });
});
