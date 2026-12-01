import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import DailyHadithArchiveScreen from "@/app/hadith/daily";
import { ensureDailyHadithPool } from "@/lib/daily-hadith";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithProviders } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/daily-hadith", () => ({
  ...jest.requireActual("@/lib/daily-hadith"),
  ensureDailyHadithPool: jest.fn(),
}));

const ensurePool = ensureDailyHadithPool as jest.MockedFunction<typeof ensureDailyHadithPool>;

beforeEach(() => {
  resetExpoRouterMock();
  ensurePool.mockReset();
});

describe("Daily hadith archive — failed pool load", () => {
  it("shows the needs-internet card with Try again instead of an endless skeleton", async () => {
    ensurePool.mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"));
    await renderWithProviders(<DailyHadithArchiveScreen />);
    expect(
      await screen.findByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();

    ensurePool.mockResolvedValueOnce(undefined);
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(ensurePool).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByText("This feature needs an internet connection. Connect and try again."),
      ).toBeNull(),
    );
  });
});
