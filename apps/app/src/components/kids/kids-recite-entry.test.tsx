import { fireEvent, screen } from "@testing-library/react-native";

import { KidsReciteEntry } from "@/components/kids/kids-recite-entry";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

describe("KidsReciteEntry", () => {
  const onPlatform = usePlatformSwitch();
  beforeEach(resetExpoRouterMock);

  it("links to kids recite-along with its hint", async () => {
    await renderWithTheme(<KidsReciteEntry />);
    expect(screen.getByText("Recite a short surah and watch the words light up.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Recite along"));
    expect(mockRouter.push).toHaveBeenCalledWith("/kids/recite");
  });

  it("is hidden on TV where practice is unavailable", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(<KidsReciteEntry />);
    expect(screen.queryByText("Recite along")).toBeNull();
  });
});
