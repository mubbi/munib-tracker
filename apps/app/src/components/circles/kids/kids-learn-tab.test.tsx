import { fireEvent, screen } from "@testing-library/react-native";

import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

const mockMissingSurahs = new Set<number>();

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/quran-meta", () => {
  const actual = jest.requireActual("@/lib/quran-meta");
  return {
    ...actual,
    getSurahByNumber: (n: number) =>
      mockMissingSurahs?.has(n) ? undefined : actual.getSurahByNumber(n),
  };
});

import { KidsLearnTab } from "./kids-learn-tab";

beforeEach(() => {
  resetExpoRouterMock();
  mockMissingSurahs.clear();
});

describe("KidsLearnTab", () => {
  it.each([
    ["How to pray", "/kids/salah"],
    ["Stories of the prophets", "/kids/prophets"],
    ["Arabic letters", "/learn-quran/letters"],
    ["The 99 Names of Allah", "/names-of-allah"],
  ])("opens %s at %s", async (label, route) => {
    await renderWithTheme(<KidsLearnTab />);
    await fireEvent.press(screen.getByText(label));
    expect(mockRouter.push).toHaveBeenCalledWith(route);
  });

  it("lists the short surahs by name and opens one in the reader", async () => {
    await renderWithTheme(<KidsLearnTab />);
    expect(screen.getByText("Short surahs")).toBeTruthy();
    expect(screen.getByText("1. Al-Fatihah")).toBeTruthy();
    await fireEvent.press(screen.getByText("112. Al-Ikhlas"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "112" },
    });
  });

  it("falls back to the surah number when its metadata is missing", async () => {
    mockMissingSurahs.add(114);
    await renderWithTheme(<KidsLearnTab />);
    expect(screen.getByText("114")).toBeTruthy();
    expect(screen.queryByText(/^114\. /)).toBeNull();
  });
});
