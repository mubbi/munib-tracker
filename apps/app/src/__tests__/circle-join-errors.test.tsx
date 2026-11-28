import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import CircleJoinScreen from "@/app/circle/join/[code]";
import { resetAuthMock } from "@/test-support/mocks/auth-provider";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/app-links/open-in-app-banner", () => ({ OpenInAppBanner: () => null }));

type PreviewState = {
  data?: {
    circleType: "khatm";
    circleName: string;
    memberCount: number;
    alreadyMember: boolean;
  };
  isError: boolean;
  isLoading: boolean;
  error: unknown;
  refetch: jest.Mock;
};

let mockPreview: PreviewState;
const mockJoin = jest.fn();

jest.mock("@/lib/circles/hooks", () => ({
  useCircleAuth: () => ({ hasSession: true, isAccount: true }),
  useInvitePreview: () => mockPreview,
  useCircleMutation: () => ({ mutateAsync: mockJoin, isPending: false }),
}));

const NEEDS_INTERNET = "This feature needs an internet connection. Connect and try again.";
const SERVER_ERROR =
  "Something went wrong on the Munib Tracker server. Please try again in a moment.";

beforeEach(() => {
  resetExpoRouterMock();
  resetAuthMock();
  resetToastMock();
  mockJoin.mockReset();
  setMockSearchParams({ code: "ABCDEFGH23" });
  mockPreview = {
    data: undefined,
    isError: false,
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  };
});

describe("circle invite landing — request failures", () => {
  it("says the preview needs internet when it never reached the server", async () => {
    mockPreview = { ...mockPreview, isError: true, error: new ApiError("offline", 0) };
    await renderWithTheme(<CircleJoinScreen />);
    expect(screen.getByText(NEEDS_INTERNET)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(mockPreview.refetch).toHaveBeenCalled();
  });

  it("blames the server (not the connection) for a 5xx preview", async () => {
    mockPreview = { ...mockPreview, isError: true, error: new ApiError("boom", 503) };
    await renderWithTheme(<CircleJoinScreen />);
    expect(screen.getByText(SERVER_ERROR)).toBeTruthy();
  });

  it("keeps the invite-specific copy for a known status and toasts a failed join", async () => {
    mockPreview = {
      ...mockPreview,
      data: {
        circleType: "khatm",
        circleName: "Ramadan khatm",
        memberCount: 3,
        alreadyMember: false,
      },
    };
    mockJoin.mockRejectedValueOnce(new ApiError("boom", 500));
    await renderWithTheme(<CircleJoinScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Join" }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(SERVER_ERROR));
  });
});
