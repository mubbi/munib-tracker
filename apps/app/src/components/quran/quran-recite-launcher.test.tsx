import { act, render, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useReciteAlongLauncher } from "@/components/quran/quran-recite-launcher";
import { ReciteAlongSectionSheet } from "@/components/quran/recite-along-section-sheet";
import type { Passage } from "@/lib/quran-companion/types";
import { reciteAlongHref } from "@/lib/recite-along/passages";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/quran/recite-along-section-sheet", () => ({
  ReciteAlongSectionSheet: jest.fn(() => null),
}));
const mockAvailable = jest.fn(() => true);
jest.mock("@/hooks/use-recite-along-available", () => ({
  useReciteAlongAvailable: () => mockAvailable(),
}));

const SHORT: Passage = { surah: 112, ayahStart: 1, ayahEnd: 4 };
const LONG: Passage = { surah: 18, ayahStart: 1, ayahEnd: 110 };

async function setup() {
  return await renderHook(() => useReciteAlongLauncher());
}

/** Renders the hook's `sheet` node and returns the mocked sheet's latest props. */
async function sheetProps(sheet: ReactNode) {
  await render(<View>{sheet}</View>);
  return lastProps(jest.mocked(ReciteAlongSectionSheet));
}

describe("useReciteAlongLauncher", () => {
  beforeEach(() => {
    resetExpoRouterMock();
    jest.mocked(ReciteAlongSectionSheet).mockClear();
    mockAvailable.mockReturnValue(true);
  });

  it("mirrors recite-along availability", async () => {
    mockAvailable.mockReturnValue(false);
    const { result } = await setup();
    expect(result.current.available).toBe(false);
  });

  it("opens a short passage straight away in follow mode by default", async () => {
    const { result } = await setup();
    await act(async () => result.current.launch(SHORT));
    expect(mockRouter.push).toHaveBeenCalledWith(reciteAlongHref(SHORT, "follow"));
    expect(result.current.sheet).toBeNull();
  });

  it("keeps the requested mode for a short passage", async () => {
    const { result } = await setup();
    await act(async () => result.current.launch(SHORT, "check"));
    expect(mockRouter.push).toHaveBeenCalledWith(reciteAlongHref(SHORT, "check"));
  });

  it("asks whole-or-sections for a long passage, then routes the pick", async () => {
    const { result } = await setup();
    await act(async () => result.current.launch(LONG, "check"));
    expect(mockRouter.push).not.toHaveBeenCalled();

    const props = await sheetProps(result.current.sheet);
    expect(props).toEqual(expect.objectContaining({ visible: true, passage: LONG, mode: "check" }));

    const section: Passage = { surah: 18, ayahStart: 11, ayahEnd: 20 };
    await act(async () => props.onPick(section, "follow"));
    expect(mockRouter.push).toHaveBeenCalledWith(reciteAlongHref(section, "follow"));
    // The sheet stays mounted (closed) so it can animate out.
    expect((await sheetProps(result.current.sheet)).visible).toBe(false);
  });

  it("closes the sheet without navigating", async () => {
    const { result } = await setup();
    await act(async () => result.current.launch(LONG));
    const props = await sheetProps(result.current.sheet);
    expect(props.mode).toBe("follow");
    await act(async () => props.onClose());
    expect((await sheetProps(result.current.sheet)).visible).toBe(false);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});
