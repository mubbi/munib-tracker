import type {
  MadhhabId,
  WasiyyahBequest,
  WasiyyahData,
  WasiyyahDebtLine,
  WasiyyahTrustLine,
} from "@munib-tracker/shared/types";

import { makeDebt } from "@/lib/debts/test-fixtures";

import {
  bequestAmount,
  computeWasiyyah,
  emptyWasiyyahData,
  importDebtLines,
  importTrustLines,
  openIOweTotal,
} from "./wasiyyah";

function will(overrides: Partial<WasiyyahData> = {}): WasiyyahData {
  return {
    ...emptyWasiyyahData("2026-11-23", "USD"),
    testator: { name: "Aminah", date: "2026-11-23" },
    witnesses: ["Ali", "Umar"],
    ...overrides,
  };
}
const bequest = (o: Partial<WasiyyahBequest>): WasiyyahBequest => ({
  id: "b1",
  beneficiary: "Masjid fund",
  kind: "charity",
  isHeir: false,
  ...o,
});
const zakatLine = (amount: number): WasiyyahDebtLine => ({
  id: "z",
  source: "zakat",
  label: "",
  amount,
  currency: "USD",
  confirmed: true,
});
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe("bequestAmount", () => {
  it("turns a percent bequest into money from the net (capped at 100%, never negative)", () => {
    expect(bequestAmount(bequest({ percent: 10 }), 900)).toBe(90);
    expect(bequestAmount(bequest({ percent: 150 }), 300)).toBe(300);
    expect(bequestAmount(bequest({ percent: 20 }), -50)).toBe(0);
  });

  it("falls back to the fixed amount when the percent is zero or missing", () => {
    expect(bequestAmount(bequest({ percent: 0, amount: 25 }), 900)).toBe(25);
    expect(bequestAmount(bequest({ amount: 40 }), 900)).toBe(40);
  });
});

describe("computeWasiyyah — limit views with an estate", () => {
  it("percent bequests count against the third of the net", () => {
    const c = computeWasiyyah(
      will({ estimatedEstate: 900, bequests: [bequest({ percent: 40 })] }),
      "shafii",
    );
    expect(c.limitView).toMatchObject({ view: "capital", limit: 300, used: 360 });
    expect(codes(c.errors)).toContain("over_third");
  });

  it("with no school and no obligations to Allah both views tie — the capital view is kept", () => {
    const c = computeWasiyyah(
      will({ estimatedEstate: 900, bequests: [bequest({ amount: 100 })] }),
      null,
    );
    expect(c.applied).toBe("stricter");
    expect(c.limitView?.view).toBe("capital");
    expect(c.limitView?.room).toBe(200);
  });
});

describe("computeWasiyyah — estate_needed without an estimate", () => {
  const percentOnly = [bequest({ percent: 10 })];

  it.each<[string, MadhhabId | null, boolean]>([
    ["no school", null, true],
    ["Hanafi", "hanafi", true],
    ["Shafi'i", "shafii", false],
    ["Hanbali", "hanbali", false],
  ])("obligations to Allah + percent bequests (%s) → warned: %s", (_label, school, warned) => {
    const c = computeWasiyyah(will({ debts: [zakatLine(50)], bequests: percentOnly }), school);
    expect(codes(c.warnings).includes("estate_needed")).toBe(warned);
  });

  it("no obligations to Allah and only percent bequests → no warning", () => {
    const c = computeWasiyyah(will({ bequests: percentOnly }), null);
    expect(codes(c.warnings)).not.toContain("estate_needed");
  });

  it("obligations to Allah but no bequests → no warning", () => {
    const c = computeWasiyyah(will({ debts: [zakatLine(50)] }), null);
    expect(codes(c.warnings)).not.toContain("estate_needed");
  });
});

describe("imports", () => {
  it("imports an open debt without a principal as a line without an amount", () => {
    const lines = importDebtLines([], {
      debts: [makeDebt({ id: "x", amount: undefined, counterparty: "Hamza" })],
      obligations: [],
      vows: [],
    });
    expect(lines).toEqual([
      { id: "debt:x", source: "debt", sourceId: "x", label: "Hamza", confirmed: false },
    ]);
  });

  it("trusts keep confirmations by source id, keep manual lines, and omit empty item / amount", () => {
    const existing: WasiyyahTrustLine[] = [
      { id: "trust:t1", sourceId: "t1", counterparty: "Old", confirmed: true },
      { id: "manual-1", counterparty: "Neighbour", item: "Book", confirmed: true },
    ];
    const debts = [
      makeDebt({ id: "t1", direction: "trust_held", amount: 500, currency: "EUR" }),
      makeDebt({ id: "t2", direction: "trust_held", amount: undefined, counterparty: "Bilal" }),
      makeDebt({ id: "t3", direction: "trust_held", status: "settled" }),
    ];
    expect(importTrustLines(existing, debts)).toEqual([
      {
        id: "trust:t1",
        sourceId: "t1",
        counterparty: "Yusuf",
        amount: 500,
        currency: "EUR",
        confirmed: true,
      },
      { id: "trust:t2", sourceId: "t2", counterparty: "Bilal", confirmed: false },
      existing[1],
    ]);
  });

  it("openIOweTotal skips balances without a principal", () => {
    expect(
      openIOweTotal(
        [makeDebt({ id: "a", amount: 30 }), makeDebt({ id: "b", amount: undefined })],
        "USD",
      ),
    ).toBe(30);
  });
});
