import type { Ayah } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";
import { useSurahListNavigation } from "@/components/quran/surah-reader/use-surah-list-navigation";
import { Spacing } from "@/constants/theme";
import { buildAyah } from "@/test-support/fixtures/quran";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const mockUseScrollToActiveIndex = jest.fn(
  (_ref: unknown, _key: unknown, _indexForKey: (k: string) => number, _config: unknown) => ({
    onScrollToIndexFailed: mockOnFailed,
  }),
);
const mockUseScrollToActive = jest.fn((_ref: unknown, _key: unknown, _offset: number) => ({
  register: mockRegister,
  onScroll: mockOnScroll,
}));
const mockOnFailed = jest.fn();
const mockRegister = jest.fn();
const mockOnScroll = jest.fn();
jest.mock("@/hooks/use-scroll-to-active", () => ({
  useScrollToActiveIndex: (
    ref: unknown,
    key: unknown,
    indexForKey: (k: string) => number,
    config: unknown,
  ) => mockUseScrollToActiveIndex(ref, key, indexForKey, config),
  useScrollToActive: (ref: unknown, key: unknown, offset: number) =>
    mockUseScrollToActive(ref, key, offset),
}));

const mockGetPageForAyah = jest.fn((_surah: number, _ayah: number) => 42);
jest.mock("@/lib/quran", () => ({
  getPageForAyah: (surah: number, ayah: number) => mockGetPageForAyah(surah, ayah),
}));

const mockUpdateQuranPrefs = jest.fn(async () => {});
jest.mock("@/lib/settings/quran-shortcuts", () => ({
  updateQuranPrefs: (patch: unknown) => mockUpdateQuranPrefs(patch),
}));

const AYAHS: Ayah[] = [1, 2, 3].map((n) => buildAyah({ surah: 2, ayah: n }));

type Props = Parameters<typeof useSurahListNavigation>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    surahNumber: 2,
    ayahs: AYAHS,
    tv: false,
    tvMappedList: false,
    audioActiveKey: undefined,
    focusAyah: undefined,
    topVisibleAyahRef: { current: null },
    markUserMoved: jest.fn(),
    flashAyah: jest.fn(),
    ...overrides,
  };
  const hook = await renderHook(() => useSurahListNavigation(props));
  return { ...hook, props };
}

function lastActiveIndexArgs() {
  const call = mockUseScrollToActiveIndex.mock.lastCall;
  if (!call) throw new Error("useScrollToActiveIndex not called");
  return call;
}
function lastActiveArgs() {
  const call = mockUseScrollToActive.mock.lastCall;
  if (!call) throw new Error("useScrollToActive not called");
  return call;
}

describe("useSurahListNavigation", () => {
  beforeEach(() => {
    resetExpoRouterMock();
    mockUseScrollToActiveIndex.mockClear();
    mockUseScrollToActive.mockClear();
    mockGetPageForAyah.mockClear();
    mockUpdateQuranPrefs.mockClear();
  });

  it("follows the playing ayah in the FlatList on phone", async () => {
    const { result } = await setup({ audioActiveKey: "2:3", focusAyah: 1 });
    const [, key, indexForKey, config] = lastActiveIndexArgs();
    expect(key).toBe("2:3");
    expect(indexForKey("2:2")).toBe(1);
    expect(indexForKey("5:2")).toBe(-1);
    expect(config).toEqual({ viewOffset: Spacing.two, itemCount: 3 });
    const [, tvKey, offset] = lastActiveArgs();
    expect(tvKey).toBeNull();
    expect(offset).toBe(96);
    expect(result.current.onScrollToIndexFailed).toBe(mockOnFailed);
    expect(result.current.registerAyahScroll).toBe(mockRegister);
    expect(result.current.onTvActiveScroll).toBe(mockOnScroll);
  });

  it("follows the deep-linked ayah when nothing plays", async () => {
    await setup({ focusAyah: 2 });
    expect(lastActiveIndexArgs()[1]).toBe("2:2");
  });

  it("has no active key without audio or a deep link", async () => {
    await setup();
    expect(lastActiveIndexArgs()[1]).toBeUndefined();
  });

  it("follows inside the screen ScrollView for the TV mapped list", async () => {
    await setup({ tv: true, tvMappedList: true, focusAyah: 2 });
    expect(lastActiveIndexArgs()[1]).toBeUndefined();
    const [, key, offset] = lastActiveArgs();
    expect(key).toBe("2:2");
    expect(offset).toBe(148);
  });

  describe("scrollToTop", () => {
    it("scrolls the FlatList to offset 0", async () => {
      const { result } = await setup();
      const scrollToOffset = jest.fn();
      (result.current.listRef as { current: unknown }).current = { scrollToOffset };
      await act(async () => result.current.scrollToTop());
      expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: true });
    });

    it("scrolls the screen ScrollView on the TV mapped list", async () => {
      const { result } = await setup({ tvMappedList: true });
      const scrollTo = jest.fn();
      (result.current.screenScrollRef as { current: unknown }).current = { scrollTo };
      await act(async () => result.current.scrollToTop());
      expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
    });

    it("is safe before the lists mount", async () => {
      const phone = await setup();
      await act(async () => phone.result.current.scrollToTop());
      const tv = await setup({ tvMappedList: true });
      await act(async () => tv.result.current.scrollToTop());
      expect(phone.result.current.listRef.current).toBeNull();
      expect(tv.result.current.screenScrollRef.current).toBeNull();
    });
  });

  describe("goToSurah", () => {
    it.each([0, 115, 2])("ignores surah %i", async (n) => {
      const { result } = await setup();
      await act(async () => result.current.goToSurah(n));
      expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it("replaces the route with another surah", async () => {
      const { result } = await setup();
      await act(async () => result.current.goToSurah(3));
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: "/quran/[surah]",
        params: { surah: "3" },
      });
    });
  });

  describe("jumpToAyah", () => {
    it("ignores an ayah outside the surah", async () => {
      const { result, props } = await setup();
      await act(async () => result.current.jumpToAyah(9));
      expect(props.markUserMoved).not.toHaveBeenCalled();
      expect(props.flashAyah).not.toHaveBeenCalled();
    });

    it("marks a user move, scrolls and flashes the target", async () => {
      const { result, props } = await setup();
      const scrollToIndex = jest.fn();
      (result.current.listRef as { current: unknown }).current = { scrollToIndex };
      await act(async () => result.current.jumpToAyah(3));
      expect(props.markUserMoved).toHaveBeenCalledTimes(1);
      expect(scrollToIndex).toHaveBeenCalledWith({
        index: 2,
        animated: true,
        viewOffset: Spacing.two,
      });
      expect(props.flashAyah).toHaveBeenCalledWith(3);
    });

    it("still flashes when the list is not mounted", async () => {
      const { result, props } = await setup();
      await act(async () => result.current.jumpToAyah(1));
      expect(props.flashAyah).toHaveBeenCalledWith(1);
    });
  });

  describe("handleLayoutSelect", () => {
    it("persists the ayah layout without navigating", async () => {
      const { result } = await setup();
      await act(async () => result.current.handleLayoutSelect("ayah"));
      expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ readerLayout: "ayah" });
      expect(mockRouter.push).not.toHaveBeenCalled();
    });

    it("opens the page reader at the top-most ayah on screen", async () => {
      const { result } = await setup({ topVisibleAyahRef: { current: 3 }, focusAyah: 1 });
      await act(async () => result.current.handleLayoutSelect("mushaf"));
      expect(mockUpdateQuranPrefs).toHaveBeenCalledWith({ readerLayout: "mushaf" });
      expect(mockGetPageForAyah).toHaveBeenCalledWith(2, 3);
      expect(mockRouter.push).toHaveBeenCalledWith("/quran/page/42?surah=2&ayah=3");
    });

    it("falls back to the deep-linked ayah, then ayah 1", async () => {
      const focused = await setup({ focusAyah: 2 });
      await act(async () => focused.result.current.handleLayoutSelect("page"));
      expect(mockRouter.push).toHaveBeenLastCalledWith("/quran/page/42?surah=2&ayah=2");

      const plain = await setup();
      await act(async () => plain.result.current.handleLayoutSelect("page"));
      expect(mockRouter.push).toHaveBeenLastCalledWith("/quran/page/42?surah=2&ayah=1");
    });
  });
});
