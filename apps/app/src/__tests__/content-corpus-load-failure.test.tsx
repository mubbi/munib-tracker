import { fireEvent, screen } from "@testing-library/react-native";

import DuaDetailScreen from "@/app/dua/detail/[id]";
import ZikrCategoryScreen from "@/app/zikr/[category]";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithProviders } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "react-native-gesture-handler",
  () => require("@/test-support/mocks/gesture-handler").gestureHandlerMock,
);

const mockRetry = jest.fn();
jest.mock("@/hooks/use-content-corpus", () => ({
  useContentCorpus: () => ({
    items: [],
    ready: true,
    failed: true,
    error: new TypeError("Failed to fetch dynamically imported module"),
    retry: mockRetry,
  }),
}));

const NEEDS_INTERNET = "This feature needs an internet connection. Connect and try again.";

beforeEach(() => {
  resetExpoRouterMock();
  mockRetry.mockReset();
});

describe("content corpus load failure — never a not-found / empty state", () => {
  it("dua detail offers Try again instead of 'not found'", async () => {
    setMockSearchParams({ id: "dua-1" });
    await renderWithProviders(<DuaDetailScreen />);
    expect(await screen.findByText(NEEDS_INTERNET)).toBeTruthy();
    expect(screen.queryByText("Dua not found")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockRetry).toHaveBeenCalled();
  });

  it("zikr category offers Try again instead of an empty set", async () => {
    setMockSearchParams({ category: "morning" });
    await renderWithProviders(<ZikrCategoryScreen />);
    expect(await screen.findByText(NEEDS_INTERNET)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockRetry).toHaveBeenCalled();
  });
});
