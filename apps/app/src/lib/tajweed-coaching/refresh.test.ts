import { fetchSurahTajweed } from "@/api/quran-tajweed";
import { fetchSurahWords } from "@/api/quran-words";
import { buildDueQueue } from "@/lib/quran-companion/due-queue";
import { loadFlaggedWords } from "@/lib/quran-pronunciation/flagged-words";
import { hifzStore } from "@/stores/hifz-store";
import { quranCompanionPrefsStore } from "@/stores/quran-companion-prefs-store";
import { quranMemorizationStore } from "@/stores/quran-memorization-store";
import { quranPracticeStore } from "@/stores/quran-practice-store";
import { tajweedCoachingStore } from "@/stores/tajweed-coaching-store";

import { studyWordTajweed } from "./ayah-words";
import { buildCoachingPlan, collectCoachingAyahs } from "./plan";
import { refreshCoachingPlan } from "./refresh";

jest.mock("@/api/quran-tajweed", () => ({ fetchSurahTajweed: jest.fn() }));
jest.mock("@/api/quran-words", () => ({ fetchSurahWords: jest.fn() }));
jest.mock("@/lib/quran-companion/due-queue", () => ({ buildDueQueue: jest.fn(() => []) }));
jest.mock("@/lib/quran-pronunciation/flagged-words", () => ({
  loadFlaggedWords: jest.fn(async () => []),
  alignmentBoundaryReliable: jest.fn(() => true),
}));
jest.mock("./ayah-words", () => ({
  studyWordTajweed: jest.fn((_segments: unknown, words: string[]) =>
    words.map((w) => ({ word: w, categories: [] })),
  ),
}));
jest.mock("./plan", () => ({
  ...jest.requireActual("./plan"),
  collectCoachingAyahs: jest.fn(() => []),
  buildCoachingPlan: jest.fn(() => null),
}));

function mockFakeStore<T extends object>(state: T) {
  let current = { isReady: true, load: jest.fn(async () => {}), ...state };
  return {
    getState: () => current,
    setState: (patch: Partial<typeof current>) => {
      current = { ...current, ...patch };
    },
  };
}

jest.mock("@/stores/quran-companion-prefs-store", () => ({
  quranCompanionPrefsStore: mockFakeStore({ prefs: { includeHifzReview: true } }),
}));
jest.mock("@/stores/quran-practice-store", () => ({
  quranPracticeStore: mockFakeStore({ history: { sessions: [] } }),
}));
jest.mock("@/stores/quran-memorization-store", () => ({
  quranMemorizationStore: mockFakeStore({ records: {} }),
}));
jest.mock("@/stores/hifz-store", () => ({ hifzStore: mockFakeStore({ statuses: {} }) }));
jest.mock("@/stores/tajweed-coaching-store", () => ({
  tajweedCoachingStore: mockFakeStore({
    data: { heads: {} } as { heads: object; plan?: unknown },
    setPlan: jest.fn(async () => {}),
  }),
}));

const mockTajweed = fetchSurahTajweed as jest.Mock;
const mockWords = fetchSurahWords as jest.Mock;
const mockCollect = collectCoachingAyahs as jest.Mock;
const mockBuild = buildCoachingPlan as jest.Mock;
const NOW = new Date(2026, 10, 30, 12, 0, 0);
const PLAN = { createdAt: "2026-11-30T12:00:00.000Z", items: [] };

type Fake = ReturnType<typeof mockFakeStore<Record<string, unknown>>>;
const coaching = tajweedCoachingStore as unknown as Fake;
const setPlan = () => coaching.getState().setPlan as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  for (const store of [
    quranCompanionPrefsStore,
    quranPracticeStore,
    quranMemorizationStore,
    hifzStore,
  ]) {
    (store as unknown as Fake).setState({ isReady: true });
  }
  coaching.setState({ isReady: true, data: { heads: {} } });
  mockCollect.mockReturnValue([]);
  mockBuild.mockReturnValue(null);
});

describe("refreshCoachingPlan", () => {
  it("loads unready stores and clears the plan when there is no practice", async () => {
    const practice = quranPracticeStore as unknown as Fake;
    practice.setState({ isReady: false });
    await expect(refreshCoachingPlan({ now: NOW })).resolves.toEqual({
      outcome: "no-practice",
      plan: null,
    });
    expect(practice.getState().load).toHaveBeenCalledTimes(1);
    expect((hifzStore as unknown as Fake).getState().load).not.toHaveBeenCalled();
    expect(buildDueQueue).toHaveBeenCalledWith(
      expect.objectContaining({ includeHifzReview: true, today: "2026-11-30" }),
    );
    expect(loadFlaggedWords).toHaveBeenCalled();
    expect(setPlan()).toHaveBeenCalledWith(null);
  });

  it("keeps the stored plan when no surah's markup could be loaded", async () => {
    coaching.setState({ data: { heads: {}, plan: PLAN } });
    mockCollect.mockReturnValue([
      { surah: 1, ayah: 1, source: "weak" },
      { surah: 2, ayah: 5, source: "due" },
    ]);
    mockTajweed.mockImplementation(async (surah: number) => {
      if (surah === 1) throw new Error("offline");
      return { "5": [] };
    });
    mockWords.mockResolvedValue({ "5": [{ arabic: "x" }] });
    await expect(refreshCoachingPlan({ now: NOW })).resolves.toEqual({
      outcome: "offline",
      plan: PLAN,
    });
    expect(setPlan()).not.toHaveBeenCalled();
  });

  it("reports offline with no stored plan", async () => {
    mockCollect.mockReturnValue([{ surah: 3, ayah: 1, source: "weak" }]);
    mockTajweed.mockResolvedValue({});
    mockWords.mockResolvedValue({ "1": [{ arabic: "x" }] });
    await expect(refreshCoachingPlan()).resolves.toEqual({ outcome: "offline", plan: null });
    expect(mockWords).toHaveBeenCalledWith(3, "en");
  });

  it("builds and saves a plan from the ayahs whose markup and words loaded", async () => {
    const ayahs = [
      { surah: 1, ayah: 1, source: "weak" },
      { surah: 1, ayah: 2, source: "weak" },
      { surah: 2, ayah: 3, source: "due" },
    ];
    mockCollect.mockReturnValue(ayahs);
    mockTajweed.mockImplementation(async (surah: number) =>
      surah === 1 ? { "1": [{ text: "a" }], "2": [{ text: "b" }] } : { "3": [{ text: "c" }] },
    );
    mockWords.mockImplementation(async (surah: number) =>
      surah === 1 ? { "1": [{ arabic: "w1" }], "2": [] } : { "3": [{ arabic: "w3" }] },
    );
    mockBuild.mockReturnValue(PLAN);

    await expect(refreshCoachingPlan({ language: "ur", now: NOW })).resolves.toEqual({
      outcome: "ok",
      plan: PLAN,
    });
    expect(mockWords).toHaveBeenCalledWith(1, "ur");
    expect(studyWordTajweed).toHaveBeenCalledTimes(2);
    const input = mockBuild.mock.calls[0]?.[0];
    expect([...input.wordData.keys()].sort()).toEqual(["1:1", "2:3"]);
    expect(input).toMatchObject({ ayahs, alignmentReliable: true, now: NOW });
    expect(setPlan()).toHaveBeenCalledWith(PLAN);
  });

  it("clears the plan when the ayahs have nothing coachable", async () => {
    mockCollect.mockReturnValue([{ surah: 1, ayah: 1, source: "weak" }]);
    mockTajweed.mockResolvedValue({ "1": [{ text: "a" }] });
    mockWords.mockResolvedValue({ "1": [{ arabic: "w" }] });
    await expect(refreshCoachingPlan({ now: NOW })).resolves.toEqual({
      outcome: "empty",
      plan: null,
    });
    expect(setPlan()).toHaveBeenCalledWith(null);
  });
});
