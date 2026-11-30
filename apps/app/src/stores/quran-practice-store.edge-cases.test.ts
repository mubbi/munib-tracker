import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";

import { QuranPracticeRepository } from "@/db/repositories/quran-practice-repository";
import { RecitationTotalsRepository } from "@/db/repositories/recitation-totals-repository";
import { EMPTY_HISTORY } from "@/lib/quran-companion/merge";
import { DEFAULT_COMPANION_PREFS } from "@/lib/quran-companion/prefs";
import { buildPracticeSummary } from "@/test-support/fixtures/quran-companion";

import { khatmStore } from "./khatm-store";
import { quranCompanionPrefsStore } from "./quran-companion-prefs-store";
import { quranPracticeStore, useLastPracticeCredit } from "./quran-practice-store";
import { quranReadingLogStore } from "./quran-reading-log-store";

let n = 0;
const fresh = () =>
  buildPracticeSummary({
    id: `edge-${++n}`,
    endedAt: new Date().toISOString(),
    durationMs: 60_000,
    heardAyahs: [1, 2, 3],
  });

const realPrefsLoad = quranCompanionPrefsStore.getState().load;

beforeEach(async () => {
  await AsyncStorage.clear();
  quranPracticeStore.setState({
    history: EMPTY_HISTORY,
    isReady: false,
    lastSummary: null,
    lastCredit: null,
    sitting: null,
  });
  quranReadingLogStore.setState({ log: {}, isReady: false });
  quranCompanionPrefsStore.setState({
    prefs: { ...DEFAULT_COMPANION_PREFS },
    isReady: true,
    load: realPrefsLoad,
  });
  khatmStore.setState({
    plan: null,
    ayahsRead: 0,
    unit: "ayah",
    practiceCredited: undefined,
    isReady: true,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("addSummary resilience", () => {
  it("still saves (and credits) when the stored history cannot be read", async () => {
    jest.spyOn(QuranPracticeRepository, "get").mockRejectedValueOnce(new Error("corrupt"));
    const summary = fresh();
    await quranPracticeStore.getState().addSummary(summary);
    expect(quranPracticeStore.getState().history.items[0]?.id).toBe(summary.id);
    expect(quranPracticeStore.getState().lastCredit).toMatchObject({ sessionId: summary.id });
  });

  it("warns but keeps the session when the recitation totals cannot be credited", async () => {
    jest.spyOn(RecitationTotalsRepository, "credit").mockRejectedValueOnce(new Error("quota"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const summary = fresh();
    await quranPracticeStore.getState().addSummary(summary);
    expect(warn).toHaveBeenCalledWith("Failed to credit recitation totals", expect.any(Error));
    expect(quranPracticeStore.getState().history.items[0]?.id).toBe(summary.id);
  });

  it("skips the reading credit when the companion prefs cannot be loaded", async () => {
    quranCompanionPrefsStore.setState({
      isReady: false,
      load: jest.fn(async () => {
        throw new Error("prefs unavailable");
      }),
    });
    const summary = fresh();
    await quranPracticeStore.getState().addSummary(summary);
    expect(quranPracticeStore.getState().history.items[0]?.id).toBe(summary.id);
    expect(quranPracticeStore.getState().lastCredit).toBeNull();
    expect(quranReadingLogStore.getState().log).toEqual({});
  });

  it("does not attach the credit when another summary is on screen by then", async () => {
    const summary = fresh();
    const other = fresh();
    const saving = quranPracticeStore.getState().addSummary(summary);
    quranPracticeStore.getState().setLastSummary(other);
    await saving;
    expect(quranPracticeStore.getState().lastSummary?.id).toBe(other.id);
    expect(quranPracticeStore.getState().lastCredit).toBeNull();
  });
});

describe("useLastPracticeCredit", () => {
  it("returns the credit only for the summary it belongs to", async () => {
    const summary = fresh();
    await quranPracticeStore.getState().addSummary(summary);
    const credit = quranPracticeStore.getState().lastCredit;
    expect(credit).not.toBeNull();

    const { result, rerender } = await renderHook(
      ({ id }: { id: string | undefined }) => useLastPracticeCredit(id),
      { initialProps: { id: summary.id as string | undefined } },
    );
    expect(result.current).toEqual(credit);
    await act(async () => rerender({ id: "someone-else" }));
    expect(result.current).toBeNull();
    await act(async () => rerender({ id: undefined }));
    expect(result.current).toBeNull();
  });
});
