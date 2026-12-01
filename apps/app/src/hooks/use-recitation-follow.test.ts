import { renderHook } from "@testing-library/react-native";

import { fetchAyahWordSegments } from "@/api/quran-words";
import {
  useIsRecitedAyah,
  useRecitedAyahInRange,
  useRecitedAyahKey,
  useRecitedWordIndex,
} from "@/hooks/use-recitation-follow";
import { recitationFollowStore, segmentsKey } from "@/lib/recitation-follow";
import { resetRecitation, setRecitation } from "@/test-support/recitation-follow";

jest.mock("@/api/quran-words", () => ({ fetchAyahWordSegments: jest.fn() }));

const mockFetch = jest.mocked(fetchAyahWordSegments);

describe("use-recitation-follow", () => {
  beforeEach(() => {
    resetRecitation();
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(null);
  });

  it("reports the ayah in the player, and whether it is this one", async () => {
    const key = await renderHook(() => useRecitedAyahKey());
    const mine = await renderHook(() => useIsRecitedAyah(2, 255));
    expect(key.result.current).toBeNull();
    await setRecitation({ ayahKey: "2:255" });
    expect(key.result.current).toBe("2:255");
    expect(mine.result.current).toBe(true);
    await setRecitation({ ayahKey: "2:256" });
    expect(mine.result.current).toBe(false);
  });

  it.each([
    ["2:3", 3],
    ["2:6", null],
    ["3:3", null],
    [null, null],
  ])("useRecitedAyahInRange(2, 1–5) with %p in the player → %p", async (ayahKey, expected) => {
    const { result } = await renderHook(() => useRecitedAyahInRange(2, 1, 5));
    await setRecitation({ ayahKey });
    expect(result.current).toBe(expected);
  });

  describe("useRecitedWordIndex", () => {
    it("splits the track evenly without timings, and holds the word while paused", async () => {
      const { result } = await renderHook(() => useRecitedWordIndex(2, 255, 4));
      await setRecitation({ ayahKey: "2:255", reciting: true, position: 5, duration: 8 });
      expect(result.current).toBe(2);
      await setRecitation({ ayahKey: "2:255", reciting: false, position: 5, duration: 8 });
      expect(result.current).toBe(2);
    });

    it("follows the reciter's word timings once loaded", async () => {
      const { result } = await renderHook(() => useRecitedWordIndex(2, 255, 4));
      await setRecitation({
        ayahKey: "2:255",
        reciterDir: "Alafasy_128kbps",
        reciting: true,
        position: 0.7,
        duration: 8,
        segments: {
          [segmentsKey(7, 2, 255)]: [
            [1, 0, 500],
            [2, 500, 1000],
          ],
        },
      });
      expect(result.current).toBe(1);
    });

    it("asks for the reciter's timings when its ayah starts playing", async () => {
      await renderHook(() => useRecitedWordIndex(2, 255, 4));
      expect(mockFetch).not.toHaveBeenCalled();
      await setRecitation({ ayahKey: "2:255", reciterDir: "Alafasy_128kbps" });
      expect(mockFetch).toHaveBeenCalledWith(7, 2, 255);
    });

    it.each([
      ["another ayah is playing", { ayahKey: "2:254", reciting: true, position: 1, duration: 4 }],
      ["the ayah has not started", { ayahKey: "2:255", reciting: false, position: 0, duration: 4 }],
      ["nothing is playing", { ayahKey: null }],
    ])("has no word when %s", async (_label, state) => {
      const { result } = await renderHook(() => useRecitedWordIndex(2, 255, 4));
      await setRecitation(state);
      expect(result.current).toBeNull();
    });

    it("has no word while disabled", async () => {
      const { result } = await renderHook(() => useRecitedWordIndex(2, 255, 4, false));
      await setRecitation({ ayahKey: "2:255", reciting: true, position: 1, duration: 4 });
      expect(result.current).toBeNull();
    });

    it("counts as word demand only while its ayah is in the player", async () => {
      const demand = () => recitationFollowStore.getState().wordDemand;
      const { unmount } = await renderHook(() => useRecitedWordIndex(2, 255, 4));
      expect(demand()).toBe(0);
      await setRecitation({ ayahKey: "2:255" });
      expect(demand()).toBe(1);
      await setRecitation({ ayahKey: "2:256" });
      expect(demand()).toBe(0);
      await setRecitation({ ayahKey: "2:255" });
      await unmount();
      expect(demand()).toBe(0);
    });
  });
});
