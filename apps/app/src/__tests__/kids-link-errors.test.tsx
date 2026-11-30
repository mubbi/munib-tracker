import { ApiError } from "@munib-tracker/api-client";
import { fireEvent, screen } from "@testing-library/react-native";

import KidsLinkScreen from "@/app/kids/link";
import { resetExpoRouterMock, setMockSearchParams } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/app-links/open-in-app-banner", () => ({ OpenInAppBanner: () => null }));
jest.mock("@/components/circles/nearby/nearby-join-sheet", () => ({
  JoinNearbyButton: () => null,
}));

const mockRedeem = jest.fn();
const mockSave = jest.fn();
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  redeemChildLink: (...args: unknown[]) => mockRedeem(...args),
}));
jest.mock("@/lib/circles/child-session", () => ({
  useChildSession: () => ({ token: null }),
  saveChildSession: (...args: unknown[]) => mockSave(...args),
}));

const TOKEN = "mtl_abcdefghijklmnop1234";

/**
 * Opens the screen from a kids link and confirms. MOB-SEC-1: a link never
 * redeems on open any more, so each failure case taps "Link this device" first
 * (these cases used to rely on the automatic redeem).
 */
async function openAndConfirm() {
  await renderWithTheme(<KidsLinkScreen />);
  expect(mockRedeem).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText("Link this device"));
  expect(mockRedeem).toHaveBeenCalledWith(TOKEN);
}

beforeEach(() => {
  resetExpoRouterMock();
  mockRedeem.mockReset();
  mockSave.mockReset();
  setMockSearchParams({ token: TOKEN });
});

describe("kids link — request failures", () => {
  it("says the link needs internet when the request never reached the server", async () => {
    mockRedeem.mockRejectedValue(new TypeError("Network request failed"));
    await openAndConfirm();
    expect(
      await screen.findByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
  });

  it("blames the Munib Tracker server (not the code) for a 5xx", async () => {
    mockRedeem.mockRejectedValue(new ApiError("down", 503));
    await openAndConfirm();
    expect(
      await screen.findByText(
        "Something went wrong on the Munib Tracker server. Please try again in a moment.",
      ),
    ).toBeTruthy();
  });

  it("asks to wait when rate-limited", async () => {
    mockRedeem.mockRejectedValue(new ApiError("slow down", 429));
    await openAndConfirm();
    expect(await screen.findByText("Too many tries. Please wait a few minutes.")).toBeTruthy();
  });

  it("says the code didn't work for a rejected code", async () => {
    mockRedeem.mockRejectedValue(new ApiError("gone", 410));
    await openAndConfirm();
    expect(
      await screen.findByText(
        "That code didn't work. It lasts 5 minutes and works once — ask for a new one.",
      ),
    ).toBeTruthy();
  });

  it("uses a generic retry line when saving the session fails locally", async () => {
    mockRedeem.mockResolvedValue({ childToken: "t", child: {} });
    mockSave.mockRejectedValue(new Error("storage full"));
    await openAndConfirm();
    expect(await screen.findByText("That didn't work. Try again.")).toBeTruthy();
  });
});
