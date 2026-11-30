import { act, renderHook } from "@testing-library/react-native";
import type { ListViewToken } from "react-native";
import { useSurahReadingPosition } from "@/components/quran/surah-reader/use-surah-reading-position";
import { Spacing } from "@/constants/theme";

const mockSetLastRead = jest.fn(async () => {});
const mockRecordProgress = jest.fn(async () => {});
jest.mock("@/stores/quran-store", () => ({
  useQuranActions: () => ({ setLastRead: mockSetLastRead, recordProgress: mockRecordProgress }),
}));

const mockNoteAyahRange = jest.fn();
jest.mock("@/hooks/use-quran-reading-recorder", () => ({
  useQuranReadingRecorder: () => ({ noteAyahRange: mockNoteAyahRange }),
}));

const mockSetViewport = jest.fn();
jest.mock("@/stores/quran-notes-store", () => ({
  setQuranReaderViewport: (v: unknown) => mockSetViewport(v),
}));

const FLUSH_MS = 600;
const SETTLE_MS = 900;

type Props = {
  hasSurah: boolean;
  surahNumber: number;
  focusAyah: number | undefined;
  ayahCount: number;
  audioActiveKey: string | undefined;
};

function tokens(...indexes: Array<number | null>): { viewableItems: ListViewToken[] } {
  return {
    viewableItems: indexes.map(
      (index) => ({ index, isViewable: true, item: null, key: String(index) }) as ListViewToken,
    ),
  };
}

async function setup(overrides: Partial<Props> = {}, scrollY = 0) {
  const scrollYRef = { current: scrollY };
  const initialProps: Props = {
    hasSurah: true,
    surahNumber: 2,
    focusAyah: undefined,
    ayahCount: 10,
    audioActiveKey: undefined,
    ...overrides,
  };
  const hook = await renderHook(
    (props: Props) => useSurahReadingPosition({ ...props, scrollYRef }),
    { initialProps },
  );
  return { ...hook, scrollYRef };
}

describe("useSurahReadingPosition", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSetLastRead.mockClear();
    mockRecordProgress.mockClear();
    mockNoteAyahRange.mockClear();
    mockSetViewport.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("records the entry ayah (defaulting to 1) as last read on open", async () => {
    const { result } = await setup();
    expect(mockSetLastRead).toHaveBeenCalledWith(2, 1);
    expect(result.current.topVisibleAyahRef.current).toBe(1);
    expect(result.current.viewabilityConfig).toEqual({ itemVisiblePercentThreshold: 0 });
  });

  it("uses the deep-linked focus ayah as the entry point", async () => {
    const { result } = await setup({ focusAyah: 7 });
    expect(mockSetLastRead).toHaveBeenCalledWith(2, 7);
    expect(result.current.topVisibleAyahRef.current).toBe(7);
  });

  it("does nothing on open without a surah", async () => {
    await setup({ hasSurah: false });
    expect(mockSetLastRead).not.toHaveBeenCalled();
  });

  it("tracks progress + viewport and persists the top ayah after the debounce", async () => {
    const { result } = await setup();
    await act(async () => result.current.onViewableItemsChanged(tokens(3, 4, null, 5)));
    // index 5 of 10 → 5/9
    expect(result.current.readingProgress.value).toBeCloseTo(5 / 9);
    expect(result.current.topVisibleAyahRef.current).toBe(4);
    expect(mockSetViewport).toHaveBeenLastCalledWith({ surah: 2, from: 4, to: 6 });
    expect(mockRecordProgress).not.toHaveBeenCalled();

    // A second change inside the window restarts the debounce.
    await act(async () => result.current.onViewableItemsChanged(tokens(5, 6)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockNoteAyahRange).toHaveBeenCalledTimes(1);
    expect(mockNoteAyahRange).toHaveBeenCalledWith(2, 6, 7);
    expect(mockRecordProgress).toHaveBeenCalledWith(2, 6);
  });

  it("does not re-record the same ayah twice", async () => {
    const { result } = await setup();
    await act(async () => result.current.onViewableItemsChanged(tokens(4)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    await act(async () => result.current.onViewableItemsChanged(tokens(4)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockRecordProgress).toHaveBeenCalledTimes(1);
    expect(mockNoteAyahRange).toHaveBeenCalledTimes(2);
  });

  it("skips persisting while this surah's audio plays", async () => {
    const { result } = await setup({ audioActiveKey: "2:3" });
    await act(async () => result.current.onViewableItemsChanged(tokens(5)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockNoteAyahRange).toHaveBeenCalledWith(2, 6, 6);
    expect(mockRecordProgress).not.toHaveBeenCalled();
  });

  it("keeps the viewport unchanged when no viewable row has an index", async () => {
    const { result } = await setup();
    await act(async () => result.current.onViewableItemsChanged(tokens(null)));
    expect(result.current.readingProgress.value).toBe(0);
    // The seeded entry ayah stays the top; no bottom → falls back to the top.
    expect(mockSetViewport).toHaveBeenLastCalledWith({ surah: 2, from: 1, to: 1 });
  });

  it("treats a single-ayah surah as fully read", async () => {
    const { result } = await setup({ ayahCount: 1 });
    await act(async () => result.current.onViewableItemsChanged(tokens(0)));
    expect(result.current.readingProgress.value).toBe(1);
    expect(result.current.topVisibleAyahRef.current).toBe(1);
    expect(mockSetViewport).toHaveBeenLastCalledWith({ surah: 2, from: 1, to: 1 });
  });

  it("clears the viewport when the surah has no ayahs", async () => {
    const { result } = await setup({ ayahCount: 0, hasSurah: false });
    await act(async () => result.current.onViewableItemsChanged(tokens()));
    expect(result.current.readingProgress.value).toBe(0);
    expect(result.current.topVisibleAyahRef.current).toBeNull();
    expect(mockSetViewport).toHaveBeenLastCalledWith(null);
    // Flushing with no top ayah records nothing.
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockNoteAyahRange).not.toHaveBeenCalled();
    expect(mockRecordProgress).not.toHaveBeenCalled();
  });

  it("re-asserts the entry ayah after the deep-link scroll settles", async () => {
    const { result } = await setup({ focusAyah: 5 });
    // The entry scroll peeks the previous ayah as top-most.
    await act(async () => result.current.onViewableItemsChanged(tokens(3)));
    await act(async () => {
      jest.advanceTimersByTime(SETTLE_MS);
    });
    expect(result.current.topVisibleAyahRef.current).toBe(5);
    expect(mockRecordProgress).not.toHaveBeenCalled();
  });

  it("does not walk backward before the user moves the list", async () => {
    const { result } = await setup({ focusAyah: 5 });
    await act(async () => result.current.onViewableItemsChanged(tokens(2)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockRecordProgress).not.toHaveBeenCalled();
  });

  it("lets the resume point move backward after an explicit move", async () => {
    const { result } = await setup({ focusAyah: 5 });
    await act(async () => result.current.markUserMoved());
    await act(async () => {
      jest.advanceTimersByTime(SETTLE_MS);
    });
    await act(async () => result.current.onViewableItemsChanged(tokens(2)));
    // The settle timer saw a user move, so the peeked row is kept.
    expect(result.current.topVisibleAyahRef.current).toBe(3);
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockRecordProgress).toHaveBeenCalledWith(2, 3);
  });

  it("counts a post-settle offset change beyond the threshold as user intent", async () => {
    const { result, scrollYRef } = await setup({ focusAyah: 5 }, 100);
    // Before the entry scroll settles there is no baseline offset.
    await act(async () => result.current.onScrollOffset(900));
    await act(async () => {
      jest.advanceTimersByTime(SETTLE_MS);
    });
    expect(scrollYRef.current).toBe(100);
    // Within the threshold: still not a move.
    await act(async () => result.current.onScrollOffset(100 + Spacing.six));
    await act(async () => result.current.onViewableItemsChanged(tokens(2)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockRecordProgress).not.toHaveBeenCalled();

    await act(async () => result.current.onScrollOffset(100 + Spacing.six + 1));
    // A second large offset after the move is a no-op.
    await act(async () => result.current.onScrollOffset(0));
    await act(async () => result.current.onViewableItemsChanged(tokens(1)));
    await act(async () => {
      jest.advanceTimersByTime(FLUSH_MS);
    });
    expect(mockRecordProgress).toHaveBeenCalledWith(2, 2);
  });

  it("flushes a pending position and clears the viewport on unmount", async () => {
    const { result, unmount } = await setup();
    await act(async () => result.current.onViewableItemsChanged(tokens(6, 7)));
    await act(async () => unmount());
    expect(mockRecordProgress).toHaveBeenCalledWith(2, 7);
    expect(mockNoteAyahRange).toHaveBeenCalledWith(2, 7, 8);
    expect(mockSetViewport).toHaveBeenLastCalledWith(null);
  });

  it("flushes on unmount even without a pending timer", async () => {
    const { unmount } = await setup({ focusAyah: 3 });
    await act(async () => unmount());
    // The seeded entry ayah equals the last recorded one — nothing new to persist.
    expect(mockNoteAyahRange).toHaveBeenCalledWith(2, 3, 3);
    expect(mockRecordProgress).not.toHaveBeenCalled();
  });

  it("re-seeds the entry when the surah changes", async () => {
    const { rerender } = await setup({ focusAyah: 4 });
    mockSetLastRead.mockClear();
    await rerender({
      hasSurah: true,
      surahNumber: 3,
      focusAyah: 9,
      ayahCount: 20,
      audioActiveKey: undefined,
    });
    expect(mockSetLastRead).toHaveBeenCalledWith(3, 9);
  });
});
