import { khatmPercentComplete } from "@/lib/khatm";
import * as khatmStoreModule from "@/stores/khatm-store";
import { khatmStore } from "@/stores/khatm-store";
import { quranReadingLogStore } from "@/stores/quran-reading-log-store";

import type { ReadingCreditPlan } from "./reading-credit";
import { applyKidsReadingCredit, applyReadingCredit } from "./reading-credit-apply";

type KhatmState = ReturnType<typeof khatmStore.getState>;

function plan(overrides: Partial<ReadingCreditPlan> = {}): ReadingCreditPlan {
  return {
    sessionId: "s1",
    date: "2026-11-20",
    surah: 1,
    ayahs: [1, 2, 3],
    khatmAyahs: [1, 2, 3],
    seconds: 90,
    ...overrides,
  };
}

let record: jest.Mock;
let khatm: KhatmState;

/** A fake khatm store; `creditPractice` adds `perCredit` units (default: the planned units). */
function stubKhatm(state: Partial<KhatmState>, perCredit = 0) {
  const load = jest.fn(async () => {
    khatm = { ...khatm, isReady: true };
  });
  const creditPractice = jest.fn(async (_fresh: readonly number[], units: number) => {
    khatm = { ...khatm, ayahsRead: khatm.ayahsRead + (perCredit || units) };
  });
  khatm = {
    ...khatmStore.getState(),
    isReady: true,
    plan: { days: 30, startDate: "2026-11-01", unit: "ayah" },
    unit: undefined,
    ayahsRead: 10,
    practiceCredited: undefined,
    load,
    creditPractice,
    ...state,
  } as KhatmState;
  jest.spyOn(khatmStore, "getState").mockImplementation(() => khatm);
  return { load, creditPractice };
}

beforeEach(() => {
  record = jest.fn(async () => undefined);
  jest
    .spyOn(quranReadingLogStore, "getState")
    .mockReturnValue({ ...quranReadingLogStore.getState(), record });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("applyReadingCredit", () => {
  it("logs the session and credits the personal khatm", async () => {
    const { creditPractice } = stubKhatm({});
    await expect(applyReadingCredit(plan())).resolves.toEqual({
      sessionId: "s1",
      ayahs: 3,
      khatm: { added: 3, unit: "ayah", percent: khatmPercentComplete(13, "ayah") },
    });
    expect(record).toHaveBeenCalledWith("2026-11-20", { seconds: 90, ayahs: 3, pages: 0 });
    expect(creditPractice).toHaveBeenCalledWith([1, 2, 3], 3);
  });

  it("loads the khatm store first when it is not ready yet", async () => {
    const { load } = stubKhatm({ isReady: false });
    await applyReadingCredit(plan());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reports zero ayahs when the reading log write fails", async () => {
    record.mockRejectedValue(new Error("disk"));
    stubKhatm({});
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({ ayahs: 0 });
  });

  it("skips the khatm when the session offers it nothing", async () => {
    const { creditPractice } = stubKhatm({});
    await expect(applyReadingCredit(plan({ khatmAyahs: [] }))).resolves.toEqual({
      sessionId: "s1",
      ayahs: 3,
      khatm: null,
    });
    expect(creditPractice).not.toHaveBeenCalled();
  });

  it("returns no khatm credit without an active plan", async () => {
    stubKhatm({ plan: null });
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({ khatm: null });
  });

  it("uses the store's unit, then the plan's unit, then ayahs", async () => {
    stubKhatm({ unit: "page" }, 1);
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({
      khatm: expect.objectContaining({ unit: "page" }),
    });
    stubKhatm({ plan: { days: 30, startDate: "2026-11-01", unit: "page" } }, 1);
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({
      khatm: expect.objectContaining({ unit: "page" }),
    });
    stubKhatm({ plan: { days: 30, startDate: "2026-11-01" } });
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({
      khatm: expect.objectContaining({ unit: "ayah" }),
    });
  });

  it("reports ayahs this cycle already counted without crediting again", async () => {
    const { creditPractice } = stubKhatm({});
    jest.spyOn(khatmStoreModule, "khatmPracticeCreditedAyahs").mockReturnValue(new Set([1, 2, 3]));
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({
      khatm: {
        added: 0,
        unit: "ayah",
        percent: khatmPercentComplete(10, "ayah"),
        alreadyCounted: true,
      },
    });
    expect(creditPractice).not.toHaveBeenCalled();
  });

  it("returns no khatm credit when progress did not move", async () => {
    const { creditPractice } = stubKhatm({});
    creditPractice.mockImplementation(async () => undefined);
    await expect(applyReadingCredit(plan())).resolves.toMatchObject({ khatm: null });
    expect(creditPractice).toHaveBeenCalledTimes(1);
  });

  it("swallows a failing khatm write", async () => {
    const { creditPractice } = stubKhatm({});
    creditPractice.mockRejectedValue(new Error("disk"));
    await expect(applyReadingCredit(plan())).resolves.toEqual({
      sessionId: "s1",
      ayahs: 3,
      khatm: null,
    });
  });
});

describe("applyKidsReadingCredit", () => {
  it.each([0, -1, Number.NaN])("does nothing for %p ayahs", async (ayahs) => {
    await expect(applyKidsReadingCredit("2026-11-20", ayahs)).resolves.toBe(false);
    expect(record).not.toHaveBeenCalled();
  });

  it("logs the ayahs without time or pages", async () => {
    await expect(applyKidsReadingCredit("2026-11-20", 4)).resolves.toBe(true);
    expect(record).toHaveBeenCalledWith("2026-11-20", { ayahs: 4, seconds: 0, pages: 0 });
  });

  it("returns false when the write fails", async () => {
    record.mockRejectedValue(new Error("disk"));
    await expect(applyKidsReadingCredit("2026-11-20", 4)).resolves.toBe(false);
  });
});
