import { ApiError } from "@munib-tracker/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import KidsLinkScreen from "@/app/kids/link";
import { CHILD_SESSION_META_KEY, childSessionStore } from "@/lib/circles/child-session";
import { deferred } from "@/test-support/async";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/components/app-links/open-in-app-banner", () => ({ OpenInAppBanner: () => null }));
jest.mock("@/components/circles/nearby/nearby-join-sheet", () => ({
  JoinNearbyButton: () => null,
}));

const mockRedeem = jest.fn();
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  redeemChildLink: (...args: unknown[]) => mockRedeem(...args),
}));
const mockSave = jest.fn();
jest.mock("@/lib/circles/child-session", () => {
  const actual = jest.requireActual("@/lib/circles/child-session");
  return {
    ...actual,
    saveChildSession: (...args: unknown[]) => {
      mockSave(...args);
      return actual.saveChildSession(...args);
    },
  };
});

/**
 * MOB-SEC-1 edges on top of `kids-link-confirm.test.tsx`: a kids link turns
 * the whole device into a child device of whichever family minted the token,
 * so it must redeem exactly once and only after the confirm tap, never for a
 * device that can't or shouldn't be linked, and leave nothing behind when it
 * fails or is cancelled.
 */

const TOKEN = "mtl_abcdefghijklmnop1234";
const OTHER = "mtl_zyxwvutsrqponmlk9876";
const CHILD = { id: "child-1", circleId: "circle-1", nickname: "Amina" };
const CONFIRM_TITLE = "Link this device to a child profile?";
const CODE_FAILED = "That code didn't work. It lasts 5 minutes and works once — ask for a new one.";

async function open(params: Record<string, string | string[] | undefined>) {
  setMockSearchParams(params);
  const utils = await renderWithTheme(<KidsLinkScreen />);
  await act(async () => {});
  return utils;
}

async function expectNoChildSession() {
  expect(mockSave).not.toHaveBeenCalled();
  expect(childSessionStore.getState().token).toBeNull();
  expect(await AsyncStorage.getItem(CHILD_SESSION_META_KEY)).toBeNull();
}

beforeEach(async () => {
  resetAuthMock();
  resetExpoRouterMock();
  mockRouterCanDismiss.mockReturnValue(false);
  mockRedeem.mockReset();
  mockSave.mockReset();
  childSessionStore.setState({ status: "ready", token: null, meta: null });
  await AsyncStorage.clear();
});

describe("kids link - act once on confirm", () => {
  it("redeems once even when the confirm button is tapped again while linking", async () => {
    const pending = deferred<{ childToken: string; child: typeof CHILD }>();
    mockRedeem.mockReturnValue(pending.promise);
    await open({ token: TOKEN });

    await fireEvent.press(screen.getByText("Link this device"));
    await fireEvent.press(screen.getByText("Link this device"));
    expect(mockRedeem).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ childToken: "mtc_child", child: CHILD });
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledWith("/kids");
  });

  it("can't be cancelled half-way through a redeem", async () => {
    const pending = deferred<{ childToken: string; child: typeof CHILD }>();
    mockRedeem.mockReturnValue(pending.promise);
    await open({ token: TOKEN });

    await fireEvent.press(screen.getByText("Link this device"));
    await fireEvent.press(screen.getByText("Cancel"));

    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve({ childToken: "mtc_child", child: CHILD });
    });
  });

  it("uses only the first token when the link carries several", async () => {
    mockRedeem.mockResolvedValue({ childToken: "mtc_child", child: CHILD });
    await open({ token: [TOKEN, OTHER] });

    expect(mockRedeem).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Link this device"));

    expect(mockRedeem).toHaveBeenCalledTimes(1);
    expect(mockRedeem).toHaveBeenCalledWith(TOKEN);
  });

  it("asks again for a second link opened while the screen is up, and redeems that one", async () => {
    mockRedeem.mockResolvedValue({ childToken: "mtc_child", child: CHILD });
    const { rerender } = await open({ token: TOKEN });

    setMockSearchParams({ token: OTHER });
    await rerender(<KidsLinkScreen />);
    await act(async () => {});

    expect(screen.getByText(CONFIRM_TITLE)).toBeTruthy();
    expect(mockRedeem).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Link this device"));
    expect(mockRedeem).toHaveBeenCalledWith(OTHER);
  });
});

describe("kids link - never acts on open", () => {
  it.each([
    ["a token with markup", `${TOKEN}<script>`],
    ["a token with a path", `${TOKEN}/../../settings`],
    ["a child-session token", "mtc_abcdefghijklmnop1234"],
    ["an over-long token", `mtl_${"a".repeat(65)}`],
    ["an empty token", ""],
  ])("shows no confirm card for %s", async (_label, token) => {
    await open({ token });

    expect(screen.queryByText(CONFIRM_TITLE)).toBeNull();
    expect(mockRedeem).not.toHaveBeenCalled();
    await expectNoChildSession();
  });

  it("never redeems on a device that is already a child device", async () => {
    childSessionStore.setState({ status: "ready", token: "mtc_existing", meta: null });
    await open({ token: TOKEN });

    expect(screen.getByText("This device is already linked to a child profile.")).toBeTruthy();
    expect(screen.queryByText(CONFIRM_TITLE)).toBeNull();
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it("never redeems on a TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await open({ token: TOKEN });
      expect(screen.getByText("Kids mode works on a phone or tablet.")).toBeTruthy();
      expect(screen.queryByText(CONFIRM_TITLE)).toBeNull();
    } finally {
      restore();
    }
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it("does not warn a guest that their account will be unusable", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: true });
    await open({ token: TOKEN });

    expect(screen.queryByText(/You are signed in on this device/)).toBeNull();
    expect(mockRedeem).not.toHaveBeenCalled();
  });
});

describe("kids link - failures and the paste form", () => {
  it("a rejected link saves nothing and falls back to the form without retrying", async () => {
    mockRedeem.mockRejectedValue(new ApiError("gone", 410));
    await open({ token: TOKEN });

    await fireEvent.press(screen.getByText("Link this device"));

    expect(mockRedeem).toHaveBeenCalledTimes(1);
    await expectNoChildSession();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.queryByText(CONFIRM_TITLE)).toBeNull();
    expect(screen.getByText(CODE_FAILED)).toBeTruthy();
  });

  it("a failed save after a successful redeem never enters kids mode", async () => {
    mockRedeem.mockResolvedValue({ childToken: "mtc_child", child: CHILD });
    mockSave.mockImplementationOnce(() => {
      throw new Error("secure store unavailable");
    });
    await open({ token: TOKEN });

    await fireEvent.press(screen.getByText("Link this device"));

    expect(mockRouter.replace).not.toHaveBeenCalledWith("/kids");
    expect(screen.getByText("That didn't work. Try again.")).toBeTruthy();
  });

  it("redeems a pasted code only on the tap, trimmed", async () => {
    mockRedeem.mockResolvedValue({ childToken: "mtc_child", child: CHILD });
    await open({});

    await fireEvent.changeText(screen.getByLabelText("Link code"), `  ${TOKEN}  `);
    expect(mockRedeem).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Link device"));

    expect(mockRedeem).toHaveBeenCalledTimes(1);
    expect(mockRedeem).toHaveBeenCalledWith(TOKEN);
  });

  it("keeps the link button inert for a malformed pasted code", async () => {
    await open({});

    await fireEvent.changeText(screen.getByLabelText("Link code"), "mtl_short");
    await fireEvent.press(screen.getByText("Link device"));

    expect(mockRedeem).not.toHaveBeenCalled();
  });
});
