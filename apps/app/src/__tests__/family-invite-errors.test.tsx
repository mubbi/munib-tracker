import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen } from "@testing-library/react-native";

import FamilyInviteScreen from "@/app/family/invite";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/circles/invite-panel", () => {
  const { Text } = require("react-native");
  return { InvitePanel: ({ title }: { title: string }) => <Text>{title}</Text> };
});

type CircleState = {
  data?: { myRole: "owner" | "parent" | "member" };
  isError: boolean;
  error: unknown;
  refetch: jest.Mock;
};
let mockCircle: CircleState;

jest.mock("@/lib/circles/hooks", () => ({
  useCircleAuth: () => ({ hasSession: true, isAccount: true }),
  useCircle: () => mockCircle,
}));

beforeEach(() => {
  resetExpoRouterMock();
  setMockSearchParams({ circleId: "c1" });
  mockCircle = { data: undefined, isError: false, error: null, refetch: jest.fn() };
});

describe("family invite — circle load failure", () => {
  it("explains a lost connection instead of silently hiding the parent invite", async () => {
    mockCircle = { ...mockCircle, isError: true, error: new TypeError("Failed to fetch") };
    await renderWithTheme(<FamilyInviteScreen />);

    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockCircle.refetch).toHaveBeenCalled();
    // The member invite still works without the circle.
    expect(screen.getByText("A young person 13 or over")).toBeTruthy();
  });

  it("names the Munib Tracker server for a 5xx", async () => {
    mockCircle = { ...mockCircle, isError: true, error: new ApiError("down", 500) };
    await renderWithTheme(<FamilyInviteScreen />);
    expect(
      screen.getByText(
        "Something went wrong on the Munib Tracker server. Please try again in a moment.",
      ),
    ).toBeTruthy();
  });

  it("shows the parent invite to the owner once the circle loads", async () => {
    mockCircle = { ...mockCircle, data: { myRole: "owner" } };
    await renderWithTheme(<FamilyInviteScreen />);
    expect(screen.getByText("The other parent")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
