import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import KidsLinkScreen from "@/app/kids/link";
import { appLink, restorableSharePath } from "@/lib/app-links";
import { CHILD_SESSION_META_KEY, childSessionStore } from "@/lib/circles/child-session";
import { pathFromInstallReferrer } from "@/lib/deferred-invite";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import {
  mockRouter,
  mockRouterCanDismiss,
  resetExpoRouterMock,
  setMockSearchParams,
} from "@/test-support/mocks/expo-router";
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
// The real child-session module (store + storage), with `saveChildSession` observable.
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

const TOKEN = "mtl_abcdefghijklmnop1234";
const CHILD = { id: "child-1", circleId: "circle-1", nickname: "Amina" };

/**
 * MOB-SEC-1: every way a kids link reaches the app lands on `/kids/link` with a
 * `token` param — the verified App Link, the custom scheme, and the deferred
 * install link (Play referrer on Android, pasted link on iOS). The screen must
 * treat all of them the same: show what will happen and redeem only on a tap.
 */
const LINK = appLink.kidsLink(TOKEN);
const ENTRY_PATHS: [label: string, path: string | null][] = [
  ["the HTTPS App Link", httpsPath(LINK.httpsUrl)],
  ["the custom scheme", schemePath(LINK.schemeUrl)],
  [
    "the deferred Play install referrer",
    pathFromInstallReferrer(`mt_link=${encodeURIComponent(LINK.path)}&utm_source=qr`),
  ],
  ["the deferred iOS paste", restorableSharePath(`Link my phone: ${LINK.httpsUrl}`)],
];

/** `https://my.munibtracker.app/kids/link?token=…` → `/kids/link?token=…`. */
function httpsPath(url: string): string {
  expect(url.startsWith("https://")).toBe(true);
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

/** `munib-tracker://kids/link?token=…` (or `:///…`) → `/kids/link?token=…`. */
function schemePath(url: string): string {
  expect(url.startsWith("munib-tracker:")).toBe(true);
  return `/${url.replace(/^munib-tracker:\/+/, "")}`;
}

/** Renders the screen as Expo Router would for an opened `path`. */
async function openLink(path: string | null) {
  expect(path).toBe(`/kids/link?token=${TOKEN}`);
  const query = new URLSearchParams((path ?? "").split("?")[1] ?? "");
  setMockSearchParams({ token: query.get("token") ?? undefined });
  await renderWithTheme(<KidsLinkScreen />);
  // Let any mount effect (the old auto-redeem) run.
  await act(async () => {});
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

describe("kids link — explicit confirmation (MOB-SEC-1)", () => {
  it.each(ENTRY_PATHS)("never redeems on open from %s", async (_label, path) => {
    await openLink(path);

    expect(screen.getByText("Link this device to a child profile?")).toBeTruthy();
    expect(
      screen.getByText(
        "This device will become a child device linked to a family circle. Until it is unlinked, the app opens only in kids mode, and the Salah marked here are shared with that family.",
      ),
    ).toBeTruthy();
    expect(mockRedeem).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it.each(ENTRY_PATHS)("redeems only after the tap, from %s", async (_label, path) => {
    mockRedeem.mockResolvedValue({ childToken: "mtc_child", child: CHILD });
    await openLink(path);

    await fireEvent.press(screen.getByText("Link this device"));

    expect(mockRedeem).toHaveBeenCalledTimes(1);
    expect(mockRedeem).toHaveBeenCalledWith(TOKEN);
    expect(mockSave).toHaveBeenCalledWith("mtc_child", CHILD);
    expect(mockRouter.replace).toHaveBeenCalledWith("/kids");
  });

  it.each(ENTRY_PATHS)("cancel from %s leaves no state behind", async (_label, path) => {
    await openLink(path);

    await fireEvent.press(screen.getByText("Cancel"));

    expect(mockRedeem).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(childSessionStore.getState().token).toBeNull();
    expect(childSessionStore.getState().meta).toBeNull();
    expect(await AsyncStorage.getItem(CHILD_SESSION_META_KEY)).toBeNull();
    // Left the screen (and its token) for Home — never the kids hub.
    expect(mockRouter.replace).toHaveBeenCalledWith("/");
    expect(mockRouter.replace).not.toHaveBeenCalledWith("/kids");
  });

  it("cancel goes back to where the link was opened from when it can", async () => {
    mockRouterCanDismiss.mockReturnValue(true);
    await openLink(`/kids/link?token=${TOKEN}`);

    await fireEvent.press(screen.getByText("Cancel"));

    expect(mockRouter.back).toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it("warns a signed-in adult that their account stays unusable here", async () => {
    setMockAuth({ session: { accessToken: "tok" }, isAuthenticated: true, isGuest: false });
    await openLink(`/kids/link?token=${TOKEN}`);

    expect(
      screen.getByText(
        "You are signed in on this device. You won't be able to use your own account here until this device is unlinked.",
      ),
    ).toBeTruthy();
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it("shows the paste form (no confirm card) when opened without a token", async () => {
    setMockSearchParams({});
    await renderWithTheme(<KidsLinkScreen />);

    expect(screen.queryByText("Link this device to a child profile?")).toBeNull();
    expect(screen.getByText("Link device")).toBeTruthy();
    expect(mockRedeem).not.toHaveBeenCalled();
  });

  it("ignores a malformed token in the link (no confirm card, nothing redeemed)", async () => {
    setMockSearchParams({ token: "mtl_short" });
    await renderWithTheme(<KidsLinkScreen />);
    await act(async () => {});

    expect(screen.queryByText("Link this device to a child profile?")).toBeNull();
    expect(mockRedeem).not.toHaveBeenCalled();
  });
});
