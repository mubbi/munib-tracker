import { describe, expect, it } from "vitest";
import {
  breakDownDayDuration,
  buildUniformQazaTargets,
  classifyQazaSustainability,
  computeLifetimeMissedPrayers,
  computeMissedFasts,
  computeQazaEta,
  estimateQazaDailyMinutes,
  matchQazaPlanPreset,
  qazaObligatedYears,
  suggestDailyQazaTargets,
  sumQazaDailyProgress,
  sumQazaScheduleTargets,
  validateQazaCalculatorInput,
} from "./qaza";

describe.concurrent("computeLifetimeMissedPrayers", () => {
  it("multiplies missed years by the lunar year length", () => {
    const result = computeLifetimeMissedPrayers({
      currentAge: 30,
      pubertyAge: 15,
      yearsPrayedConsistently: 5,
    });
    expect(result.missedYears).toBe(10);
    expect(result.missedDays).toBe(3540); // 10 * 354
    expect(result.byPrayer.fajr).toBe(3540);
    expect(result.byPrayer.witr).toBe(3540);
  });

  it("supports the solar year", () => {
    const result = computeLifetimeMissedPrayers({
      currentAge: 25,
      pubertyAge: 15,
      yearsPrayedConsistently: 0,
      useLunarYear: false,
    });
    expect(result.missedDays).toBe(3650); // 10 * 365
  });

  it("subtracts annual exempt days", () => {
    const result = computeLifetimeMissedPrayers({
      currentAge: 25,
      pubertyAge: 15,
      yearsPrayedConsistently: 0,
      annualExemptDays: 54, // ~ menstruation days/year
    });
    expect(result.missedDays).toBe(3000); // 10*354 - 54*10
  });

  it("never returns negative counts", () => {
    const result = computeLifetimeMissedPrayers({
      currentAge: 20,
      pubertyAge: 15,
      yearsPrayedConsistently: 10,
    });
    expect(result.missedYears).toBe(0);
    expect(result.missedDays).toBe(0);
  });
});

describe.concurrent("validateQazaCalculatorInput", () => {
  it("asks for current age when missing", () => {
    expect(
      validateQazaCalculatorInput({
        currentAge: 0,
        pubertyAge: 15,
        yearsPrayedConsistently: 0,
      }),
    ).toEqual([{ code: "needCurrentAge", field: "currentAge" }]);
  });

  it("flags puberty after current age", () => {
    expect(
      validateQazaCalculatorInput({
        currentAge: 14,
        pubertyAge: 15,
        yearsPrayedConsistently: 0,
      }),
    ).toContainEqual({ code: "pubertyAfterAge", field: "pubertyAge" });
  });

  it("flags years prayed beyond years since puberty", () => {
    const issues = validateQazaCalculatorInput({
      currentAge: 16,
      pubertyAge: 15,
      yearsPrayedConsistently: 12,
    });
    expect(issues).toContainEqual({
      code: "yearsPrayedExceed",
      field: "yearsPrayed",
      meta: { entered: 12, obligatedYears: 1 },
    });
  });

  it("flags exempt days above the selected year length", () => {
    expect(
      validateQazaCalculatorInput({
        currentAge: 30,
        pubertyAge: 15,
        yearsPrayedConsistently: 0,
        annualExemptDays: 566,
        useLunarYear: true,
      }),
    ).toContainEqual({
      code: "exemptExceedsYear",
      field: "exemptDays",
      meta: { entered: 566, maxDays: 354 },
    });
  });

  it("returns no issues for a coherent estimate", () => {
    expect(
      validateQazaCalculatorInput({
        currentAge: 30,
        pubertyAge: 15,
        yearsPrayedConsistently: 5,
        annualExemptDays: 54,
      }),
    ).toEqual([]);
  });
});

describe.concurrent("qazaObligatedYears", () => {
  it("uses current age minus puberty age", () => {
    expect(qazaObligatedYears(16, 15)).toBe(1);
    expect(qazaObligatedYears(0, 15)).toBe(0);
  });
});

describe.concurrent("breakDownDayDuration", () => {
  it("splits days into years, months, and days", () => {
    expect(breakDownDayDuration(7007)).toEqual({ years: 19, months: 2, days: 12 });
    expect(breakDownDayDuration(45)).toEqual({ years: 0, months: 1, days: 15 });
    expect(breakDownDayDuration(12)).toEqual({ years: 0, months: 0, days: 12 });
    expect(breakDownDayDuration(400)).toEqual({ years: 1, months: 1, days: 5 });
  });
});

describe.concurrent("computeQazaEta", () => {
  it("computes days and completion date", () => {
    const eta = computeQazaEta(100, 10, "2026-07-03");
    expect(eta?.days).toBe(10);
    expect(eta?.date).toBe("2026-07-13");
  });

  it("returns null for a non-positive daily target", () => {
    expect(computeQazaEta(100, 0)).toBeNull();
    expect(computeQazaEta(0, 5)).toBeNull();
  });
});

describe.concurrent("sumQazaScheduleTargets", () => {
  it("sums per-prayer targets", () => {
    expect(sumQazaScheduleTargets({ targets: { fajr: 2, dhuhr: 1 } })).toBe(3);
    expect(sumQazaScheduleTargets({ targets: {} })).toBe(0);
  });
});

describe.concurrent("sumQazaDailyProgress", () => {
  it("sums per-prayer completions for a day", () => {
    expect(sumQazaDailyProgress({ date: "2026-07-03", completed: { fajr: 2, asr: 1 } })).toBe(3);
  });
});

describe.concurrent("computeMissedFasts", () => {
  it("estimates from whole years", () => {
    expect(computeMissedFasts(3)).toBe(90);
    expect(computeMissedFasts(2, 29)).toBe(58);
  });
});

describe.concurrent("suggestDailyQazaTargets", () => {
  it("spreads each prayer's debt over the horizon and omits zero-debt prayers", () => {
    const targets = suggestDailyQazaTargets(
      [
        { prayerId: "fajr", remaining: 100 },
        { prayerId: "dhuhr", remaining: 50 },
        { prayerId: "asr", remaining: 0 },
      ],
      30,
    );
    expect(targets.fajr).toBe(4); // ceil(100/30)
    expect(targets.dhuhr).toBe(2); // ceil(50/30)
    expect(targets.asr).toBeUndefined();
  });

  it("clamps the horizon to at least one day", () => {
    expect(suggestDailyQazaTargets([{ prayerId: "isha", remaining: 7 }], 0).isha).toBe(7);
  });
});

describe.concurrent("buildUniformQazaTargets", () => {
  it("applies the same per-prayer target only where debt remains", () => {
    expect(
      buildUniformQazaTargets(
        [
          { prayerId: "fajr", remaining: 100 },
          { prayerId: "asr", remaining: 0 },
        ],
        3,
      ),
    ).toEqual({ fajr: 3 });
  });
});

describe.concurrent("classifyQazaSustainability", () => {
  it("maps daily totals to sustainability tiers", () => {
    expect(classifyQazaSustainability(0)).toBeNull();
    expect(classifyQazaSustainability(6)).toBe("easy");
    expect(classifyQazaSustainability(18)).toBe("moderate");
    expect(classifyQazaSustainability(36)).toBe("challenging");
    expect(classifyQazaSustainability(90)).toBe("intensive");
  });
});

describe.concurrent("estimateQazaDailyMinutes", () => {
  it("estimates minutes from the daily total", () => {
    expect(estimateQazaDailyMinutes(30)).toBe(75);
    expect(estimateQazaDailyMinutes(0)).toBe(0);
  });
});

describe.concurrent("matchQazaPlanPreset", () => {
  it("matches uniform presets and falls back to custom", () => {
    const counters = [
      { prayerId: "fajr" as const, remaining: 10 },
      { prayerId: "dhuhr" as const, remaining: 5 },
    ];
    expect(matchQazaPlanPreset({ fajr: 3, dhuhr: 3 }, counters)).toBe("balanced");
    expect(matchQazaPlanPreset({ fajr: 3, dhuhr: 5 }, counters)).toBe("custom");
    expect(matchQazaPlanPreset({}, counters)).toBe("custom");
  });

  it("is custom for a uniform pace that is not a preset", () => {
    const counters = [
      { prayerId: "fajr" as const, remaining: 10 },
      { prayerId: "dhuhr" as const, remaining: 5 },
    ];
    expect(matchQazaPlanPreset({ fajr: 4, dhuhr: 4 }, counters)).toBe("custom");
  });

  it("ignores cleared prayers and is custom once nothing is owed", () => {
    const counters = [
      { prayerId: "fajr" as const, remaining: 0 },
      { prayerId: "dhuhr" as const, remaining: 7 },
    ];
    expect(matchQazaPlanPreset({ fajr: 1, dhuhr: 10 }, counters)).toBe("intensive");
    expect(matchQazaPlanPreset({ fajr: 1 }, [{ prayerId: "fajr", remaining: 0 }])).toBe("custom");
    expect(matchQazaPlanPreset({ fajr: 1 }, [])).toBe("custom");
  });
});

describe("non-finite and negative inputs (PKG-10)", () => {
  const base = { currentAge: 40, pubertyAge: 15, yearsPrayedConsistently: 5 };

  it("never returns NaN from the lifetime estimate", () => {
    for (const input of [
      { ...base, currentAge: Number.NaN },
      { ...base, pubertyAge: Number.NaN },
      { ...base, currentAge: Number.POSITIVE_INFINITY },
      { ...base, yearsPrayedConsistently: Number.NaN },
      { ...base, annualExemptDays: Number.NaN },
    ]) {
      const result = computeLifetimeMissedPrayers(input);
      expect(Number.isFinite(result.missedDays)).toBe(true);
      expect(Number.isFinite(result.missedYears)).toBe(true);
      expect(Object.values(result.byPrayer).every(Number.isFinite)).toBe(true);
    }
    expect(computeLifetimeMissedPrayers({ ...base, currentAge: Number.NaN }).missedDays).toBe(0);
  });

  it("a negative years-prayed entry no longer inflates the debt", () => {
    const honest = computeLifetimeMissedPrayers({ ...base, yearsPrayedConsistently: 0 });
    const negative = computeLifetimeMissedPrayers({ ...base, yearsPrayedConsistently: -10 });
    expect(negative).toEqual(honest);
  });

  it("clamps a negative puberty age the same way qazaObligatedYears does", () => {
    expect(computeLifetimeMissedPrayers({ ...base, pubertyAge: -5 }).missedYears).toBe(35);
    expect(qazaObligatedYears(40, -5)).toBe(40);
    expect(qazaObligatedYears(40, Number.NaN)).toBe(0);
  });

  it("returns no ETA instead of a NaN-NaN-NaN date", () => {
    expect(computeQazaEta(100, Number.NaN, "2026-07-01")).toBeNull();
    expect(computeQazaEta(Number.NaN, 5, "2026-07-01")).toBeNull();
    expect(computeQazaEta(100, Number.POSITIVE_INFINITY, "2026-07-01")).toBeNull();
  });

  it("suggests no targets for a non-finite horizon or remaining count", () => {
    const counters = [
      { prayerId: "fajr" as const, remaining: 30 },
      { prayerId: "dhuhr" as const, remaining: Number.NaN },
    ];
    expect(suggestDailyQazaTargets(counters, Number.NaN)).toEqual({});
    expect(suggestDailyQazaTargets(counters, 10)).toEqual({ fajr: 3 });
  });
});

describe("validateQazaCalculatorInput — non-finite and negative entries", () => {
  const base = { currentAge: 40, pubertyAge: 15, yearsPrayedConsistently: 5, annualExemptDays: 0 };

  it.each([
    ["currentAge", { currentAge: Number.NaN }, "currentAge"],
    ["pubertyAge", { pubertyAge: Number.NaN }, "pubertyAge"],
    [
      "yearsPrayedConsistently",
      { yearsPrayedConsistently: Number.POSITIVE_INFINITY },
      "yearsPrayed",
    ],
    ["annualExemptDays", { annualExemptDays: Number.NaN }, "exemptDays"],
  ])("flags a non-finite %s as invalidNumber", (_label, patch, field) => {
    expect(validateQazaCalculatorInput({ ...base, ...patch })).toEqual([
      { code: "invalidNumber", field },
    ]);
  });

  it.each([
    ["currentAge", { currentAge: -1 }, "currentAge"],
    ["pubertyAge", { pubertyAge: -5 }, "pubertyAge"],
    ["yearsPrayedConsistently", { yearsPrayedConsistently: -10 }, "yearsPrayed"],
    ["annualExemptDays", { annualExemptDays: -3 }, "exemptDays"],
  ])("flags a negative %s as negativeNumber", (_label, patch, field) => {
    expect(validateQazaCalculatorInput({ ...base, ...patch })).toEqual([
      { code: "negativeNumber", field },
    ]);
  });

  it("reports every bad field at once and skips the range rules", () => {
    expect(
      validateQazaCalculatorInput({
        currentAge: Number.NaN,
        pubertyAge: -1,
        yearsPrayedConsistently: 0,
      }),
    ).toEqual([
      { code: "invalidNumber", field: "currentAge" },
      { code: "negativeNumber", field: "pubertyAge" },
    ]);
  });

  it("keeps needCurrentAge for a typed 0 and an omitted exempt-days field valid", () => {
    expect(validateQazaCalculatorInput({ ...base, currentAge: 0 })).toEqual([
      { code: "needCurrentAge", field: "currentAge" },
    ]);
    expect(
      validateQazaCalculatorInput({ currentAge: 40, pubertyAge: 15, yearsPrayedConsistently: 0 }),
    ).toEqual([]);
  });
});
