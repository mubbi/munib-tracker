import { act, renderHook } from "@testing-library/react-native";

import {
  TV_AYAH_PAGE_SIZE,
  tvAyahWindowSize,
  useTvAyahWindow,
} from "@/components/quran/surah-reader/use-tv-ayah-window";

describe("tvAyahWindowSize", () => {
  it.each([
    ["one page with no anchor", 40, 286, [], 40],
    ["a short surah whole", 40, 7, [], 7],
    ["ten cards past a deep-linked ayah", 40, 286, [255], 265],
    ["the furthest of several anchors", 40, 286, [12, 100, undefined], 110],
    ["no more than the surah has", 40, 286, [283], 286],
    ["anchors inside the window unchanged", 40, 286, [5, null], 40],
  ] as const)("keeps %s", (_label, count, ayahCount, anchors, expected) => {
    expect(tvAyahWindowSize(count, ayahCount, anchors)).toBe(expected);
  });
});

describe("useTvAyahWindow", () => {
  type Props = {
    enabled: boolean;
    surahNumber: number;
    ayahCount: number;
    anchors: (number | undefined)[];
  };
  const baqarah: Props = { enabled: true, surahNumber: 2, ayahCount: 286, anchors: [] };

  async function setup(initial: Props) {
    return renderHook((props: Props) => useTvAyahWindow(props), { initialProps: initial });
  }

  it("mounts the whole surah off TV", async () => {
    const { result } = await setup({ ...baqarah, enabled: false, anchors: [255] });
    expect(result.current).toEqual(expect.objectContaining({ visible: 286, hasMore: false }));
  });

  it("starts with one page and adds a page per Show more", async () => {
    const { result } = await setup(baqarah);
    expect(result.current.visible).toBe(TV_AYAH_PAGE_SIZE);
    expect(result.current.hasMore).toBe(true);
    await act(async () => result.current.showMore());
    expect(result.current.visible).toBe(TV_AYAH_PAGE_SIZE * 2);
  });

  it("follows the playing ayah and keeps those cards once playback stops", async () => {
    const { result, rerender } = await setup(baqarah);
    await rerender({ ...baqarah, anchors: [75] });
    expect(result.current.visible).toBe(85);
    await rerender({ ...baqarah, anchors: [undefined] });
    expect(result.current.visible).toBe(85);
  });

  it("starts over on another surah", async () => {
    const { result, rerender } = await setup({ ...baqarah, anchors: [200] });
    expect(result.current.visible).toBe(210);
    await rerender({ ...baqarah, surahNumber: 3, ayahCount: 200, anchors: [] });
    expect(result.current.visible).toBe(TV_AYAH_PAGE_SIZE);
  });
});
