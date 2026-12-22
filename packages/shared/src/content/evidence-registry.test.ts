import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isBundledHadithCollection,
  parseCorpusId,
  refFormatIssue,
  refKey,
} from "./content-verification";
import { fromFiqhRef, SHARED_EVIDENCE_REGISTRY } from "./evidence-registry";

describe("content verification helpers", () => {
  it("parses corpus ids", () => {
    expect(parseCorpusId("bukhari:6464")).toEqual({
      kind: "hadith",
      collection: "bukhari",
      number: 6464,
    });
    expect(parseCorpusId("quran:4:11")).toEqual({ kind: "quran", surah: 4, ayah: 11 });
    expect(parseCorpusId("bukhari:64a")).toBeNull();
    expect(parseCorpusId("bukhari")).toBeNull();
  });

  it("keys refs stably", () => {
    expect(refKey({ kind: "quran", surah: 23, ayah: 1, ayahTo: 2 })).toBe("quran:23:1-2");
    expect(refKey({ kind: "hadith", collection: "muslim", number: 1688 })).toBe("muslim:1688");
  });

  it("flags malformed or out-of-range refs", () => {
    expect(refFormatIssue({ kind: "quran", surah: 115, ayah: 1 })).not.toBeNull();
    expect(refFormatIssue({ kind: "quran", surah: 2, ayah: 287 })).not.toBeNull();
    expect(refFormatIssue({ kind: "quran", surah: 2, ayah: 5, ayahTo: 4 })).not.toBeNull();
    expect(refFormatIssue({ kind: "hadith", collection: "bukhri", number: 1 })).not.toBeNull();
    expect(refFormatIssue({ kind: "hadith", collection: "tirmidhi", number: 3957 })).not.toBeNull();
    expect(refFormatIssue({ kind: "hadith", collection: "bukhari", number: 0 })).not.toBeNull();
    expect(refFormatIssue({ kind: "hadith", collection: "nawawi40", number: 42 })).toBeNull();
    expect(refFormatIssue({ kind: "hadith", collection: "bukhari", number: 7563 })).toBeNull();
  });

  it("maps classical-work refs to nothing (cited by title)", () => {
    expect(fromFiqhRef({ kind: "book", work: "mughni" })).toBeNull();
    expect(fromFiqhRef({ kind: "quran", surah: 48, ayahFrom: 27 })).toEqual({
      kind: "quran",
      surah: 48,
      ayah: 27,
    });
    expect(fromFiqhRef({ kind: "quran", surah: 2, ayahFrom: 183, ayahTo: 185 })).toEqual({
      kind: "quran",
      surah: 2,
      ayah: 183,
      ayahTo: 185,
    });
    expect(
      fromFiqhRef({
        kind: "hadith",
        collection: "muslim",
        number: 1688,
        arabicNumber: "725",
        grade: "sahih",
      }),
    ).toEqual({ kind: "hadith", collection: "muslim", number: 1688 });
  });
});

describe("SHARED_EVIDENCE_REGISTRY", () => {
  it("collects every shared catalog, each entry with a proof log", () => {
    const prefixes = new Set(SHARED_EVIDENCE_REGISTRY.map((e) => e.source.split(/[.:]/)[0]));
    for (const p of ["fiqh", "dhulHijjah", "umrah", "fasting", "sunnahHabits", "coach"]) {
      expect(prefixes).toContain(p);
    }
    for (const entry of SHARED_EVIDENCE_REGISTRY) {
      expect(entry.proofs.length).toBeGreaterThan(0);
      for (const proof of entry.proofs) expect(proof).toMatch(/^docs\/proofs\/[\w-]+\.md$/);
    }
  });

  it.each(SHARED_EVIDENCE_REGISTRY.map((e) => [`${e.source} → ${refKey(e.ref)}`, e] as const))(
    "%s passes the format check",
    (_label, entry) => {
      expect(refFormatIssue(entry.ref)).toBeNull();
    },
  );
});

describe("SHARED_EVIDENCE_REGISTRY with sparse catalogs", () => {
  afterEach(() => {
    vi.doUnmock("../fiqh/differences");
    vi.doUnmock("../utils/coach/rules");
    vi.doUnmock("./dhul-hijjah");
    vi.resetModules();
  });

  /** Rebuild the registry over stubbed catalogs (the real ones have no gaps to skip). */
  async function registryWith(stubs: {
    fiqh: readonly unknown[];
    coach: Record<string, string>;
    dhulHijjah: Record<string, unknown>;
  }) {
    vi.resetModules();
    vi.doMock("../fiqh/differences", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      FIQH_DIFFERENCES: stubs.fiqh,
    }));
    vi.doMock("../utils/coach/rules", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      COACH_EVIDENCE: stubs.coach,
    }));
    vi.doMock("./dhul-hijjah", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      DHUL_HIJJAH_EVIDENCE: stubs.dhulHijjah,
    }));
    return (await import("./evidence-registry")).SHARED_EVIDENCE_REGISTRY;
  }

  it("skips missing ref lists, classical-work refs and unparseable coach ids", async () => {
    const registry = await registryWith({
      fiqh: [
        {
          id: "mirath.sample",
          positions: {
            hanafi: { refs: [{ kind: "quran", surah: 4, ayahFrom: 11 }] },
            maliki: {},
            shafii: { refs: [{ kind: "book", work: "mughni" }] },
          },
        },
      ],
      coach: { good: "bukhari:6464", broken: "not-a-corpus-id" },
      dhulHijjah: { empty: undefined, one: [{ kind: "quran", surah: 89, ayahFrom: 2 }] },
    });
    const sources = registry.map((e) => e.source);

    expect(registry.find((e) => e.source === "fiqh:mirath.sample.hanafi")).toEqual({
      ref: { kind: "quran", surah: 4, ayah: 11 },
      source: "fiqh:mirath.sample.hanafi",
      proofs: ["docs/proofs/madhhab.md", "docs/proofs/mirath.md"],
    });
    expect(sources).not.toContain("fiqh:mirath.sample.maliki");
    expect(sources).not.toContain("fiqh:mirath.sample.shafii");
    expect(sources).toContain("dhulHijjah.one");
    expect(sources).not.toContain("dhulHijjah.empty");
    expect(sources).toContain("coach.good");
    expect(sources).not.toContain("coach.broken");
  });
});

describe("bundled hadith collections", () => {
  it("knows which collections ship in the app bundle", () => {
    expect(isBundledHadithCollection("nawawi40")).toBe(true);
    expect(isBundledHadithCollection("riyad_assalihin")).toBe(true);
    expect(isBundledHadithCollection("bukhari")).toBe(false);
  });
});
