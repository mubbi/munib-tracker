import {
  EMPTY_TAJWEED_COACHING,
  itemNextDue,
  mergeTajweedCoaching,
  sanitizeTajweedCoaching,
} from "./progress";

describe("itemNextDue", () => {
  it("is null for an unknown (newer-client) key", () => {
    expect(itemNextDue(EMPTY_TAJWEED_COACHING, "listen:unknown")).toBeNull();
    expect(itemNextDue(EMPTY_TAJWEED_COACHING, "nope")).toBeNull();
  });

  it("reads a listen card's next due day", () => {
    const state = {
      ...EMPTY_TAJWEED_COACHING,
      listened: { madd: { count: 1, nextDueAt: "2026-12-01" } },
    };
    expect(itemNextDue(state, "listen:madd")).toBe("2026-12-01");
    expect(itemNextDue(state, "listen:ham_wasl")).toBeNull();
  });
});

describe("sanitizeTajweedCoaching — listen cards", () => {
  it("keeps valid listen entries and drops malformed fields", () => {
    const state = sanitizeTajweedCoaching({
      heads: [],
      listened: {
        madd: {
          count: 2.7,
          lastAt: "2026-11-01T00:00:00Z",
          nextDueAt: "2026-11-04",
          intervalDays: 3,
        },
        ham_wasl: { count: -1, lastAt: "", intervalDays: 5 },
        laam_shamsiyah: "bad",
        other: { count: 9 },
      },
    });
    expect(state.heads).toEqual({});
    expect(state.listened).toEqual({
      madd: { count: 2, lastAt: "2026-11-01T00:00:00Z", nextDueAt: "2026-11-04", intervalDays: 3 },
      ham_wasl: { count: 0 },
    });
  });
});

describe("sanitizeTajweedCoaching — plan", () => {
  it("drops a plan without an items array", () => {
    expect(
      sanitizeTajweedCoaching({ plan: { createdAt: "2026-11-01", items: "x" } }).plan,
    ).toBeUndefined();
    expect(sanitizeTajweedCoaching({ plan: { items: [] } }).plan).toBeUndefined();
  });

  it("keeps items with occurrences and tolerates missing / malformed words", () => {
    const state = sanitizeTajweedCoaching({
      plan: {
        createdAt: "2026-11-01",
        items: [
          { head: "qalqalah", occurrences: 3.9 },
          { head: "listen:madd", words: ["x", { surah: 1, ayah: 1, wordIndex: 0 }] },
        ],
      },
    });
    expect(state.plan?.items).toEqual([
      { head: "qalqalah", words: [], occurrences: 3 },
      { head: "listen:madd", words: [{ surah: 1, ayah: 1, wordIndex: 0 }] },
    ]);
    expect(state.plan?.wordCards).toBeUndefined();
  });

  it("keeps word cards with a valid ref and at least one known category", () => {
    const state = sanitizeTajweedCoaching({
      plan: {
        createdAt: "2026-11-01",
        items: [],
        wordCards: [
          "x",
          { surah: 1, ayah: 1, wordIndex: 0 },
          { surah: 1, ayah: 2, wordIndex: 1, categories: ["bogus", 4] },
          { surah: 1, ayah: 3, wordIndex: 2, categories: ["ghunna", "madd", "bogus"] },
        ],
      },
    });
    expect(state.plan?.wordCards).toEqual([
      { surah: 1, ayah: 3, wordIndex: 2, categories: ["ghunna", "madd"] },
    ]);
  });
});

describe("mergeTajweedCoaching", () => {
  const head = (attempts: number, lastAt?: string) => ({
    attempts,
    matched: 0,
    tryAgain: 0,
    notSure: 0,
    ...(lastAt && { lastAt }),
  });

  it("prefers a dated record over an undated one and the bigger one on a tie", () => {
    const merged = mergeTajweedCoaching(
      { heads: { qalqalah: head(5), ghunna: head(2, "2026-11-01T00:00:00Z") } },
      {
        heads: {
          qalqalah: head(1, "2026-11-01T00:00:00Z"),
          ghunna: head(4, "2026-11-01T00:00:00Z"),
        },
      },
    );
    expect(merged.heads.qalqalah?.attempts).toBe(1);
    expect(merged.heads.ghunna?.attempts).toBe(4);
    const tie = mergeTajweedCoaching(
      { heads: { ghunna: head(6) } },
      { heads: { ghunna: head(6) } },
    );
    expect(tie.heads.ghunna?.attempts).toBe(6);
  });

  it("merges listen cards when either side has them", () => {
    const merged = mergeTajweedCoaching(
      { listened: { madd: { count: 1, lastAt: "2026-11-02T00:00:00Z" } } },
      { listened: { madd: { count: 5, lastAt: "2026-11-01T00:00:00Z" }, ham_wasl: { count: 2 } } },
    );
    expect(merged.listened).toEqual({
      madd: { count: 1, lastAt: "2026-11-02T00:00:00Z" },
      ham_wasl: { count: 2 },
    });
    expect(mergeTajweedCoaching({}, {}).listened).toBeUndefined();
  });

  it("keeps the newer plan, either side's lone plan, or none", () => {
    const older = { createdAt: "2026-11-01", items: [] };
    const newer = { createdAt: "2026-11-05", items: [] };
    expect(mergeTajweedCoaching({ plan: newer }, { plan: older }).plan).toEqual(newer);
    expect(mergeTajweedCoaching({ plan: older }, { plan: newer }).plan).toEqual(newer);
    expect(mergeTajweedCoaching({ plan: older }, {}).plan).toEqual(older);
    expect(mergeTajweedCoaching({}, { plan: older }).plan).toEqual(older);
    expect(mergeTajweedCoaching({}, {}).plan).toBeUndefined();
  });
});
