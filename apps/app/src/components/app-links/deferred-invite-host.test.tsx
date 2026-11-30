import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as Application from "expo-application";
import * as Clipboard from "expo-clipboard";
import * as Linking from "expo-linking";

import { DeferredInviteHost } from "@/components/app-links/deferred-invite-host";
import { DB_KEYS } from "@/db/keys";
import { PreferencesRepository } from "@/db/repositories/preferences-repository";
import i18n from "@/i18n";
import {
  deferredOnboardingStore,
  resetDeferredOnboarding,
} from "@/lib/onboarding/deferred-onboarding";
import { preferencesStore } from "@/stores/preferences-store";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
let mockPasteButton = false;
let mockPasteData: { type: string; text?: string } = { type: "text", text: "" };
jest.mock("expo-linking", () => ({
  getInitialURL: jest.fn(async () => null),
  parse: jest.fn(() => ({ path: null })),
}));
jest.mock("expo-application", () => ({
  getInstallationTimeAsync: jest.fn(),
  getInstallReferrerAsync: jest.fn(),
}));
jest.mock("expo-clipboard", () => ({
  get isPasteButtonAvailable() {
    return mockPasteButton;
  },
  ClipboardPasteButton: ({
    testID,
    onPress,
  }: {
    testID: string;
    onPress: (data: { type: string; text?: string }) => void;
  }) => {
    const { Pressable } = require("react-native");
    return <Pressable testID={testID} onPress={() => onPress(mockPasteData)} />;
  },
  hasUrlAsync: jest.fn(),
  hasStringAsync: jest.fn(),
  getStringAsync: jest.fn(),
}));

const t = (key: string) => i18n.t(key);
const app = jest.mocked(Application);
const clipboard = jest.mocked(Clipboard);
const linking = jest.mocked(Linking);

async function freshInstall() {
  await setPreferences({ hasCompletedOnboarding: false });
  await act(async () => preferencesStore.setState({ isReady: true }));
}

describe("DeferredInviteHost", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(async () => {
    jest.clearAllMocks();
    resetExpoRouterMock();
    resetDeferredOnboarding();
    await AsyncStorage.clear();
    app.getInstallationTimeAsync.mockResolvedValue(new Date());
    app.getInstallReferrerAsync.mockResolvedValue("utm_source=google-play&utm_medium=organic");
    clipboard.hasUrlAsync.mockResolvedValue(false);
    clipboard.hasStringAsync.mockResolvedValue(false);
    clipboard.getStringAsync.mockResolvedValue("");
    linking.getInitialURL.mockResolvedValue(null);
    linking.parse.mockReturnValue({ path: null } as ReturnType<typeof Linking.parse>);
    mockPasteButton = false;
    mockPasteData = { type: "text", text: "" };
    await freshInstall();
  });

  it("Android: opens the invite carried by the Play install referrer", async () => {
    onPlatform({ OS: "android" });
    app.getInstallReferrerAsync.mockResolvedValue("mt_link=%2Fcircle%2Fjoin%2FABCDEFGH23");
    await renderWithTheme(<DeferredInviteHost />);

    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/circle/join/ABCDEFGH23"));
    expect(deferredOnboardingStore.getState().deferred).toBe(true);
    expect(await AsyncStorage.getItem(DB_KEYS.deferredInviteChecked)).toBe("true");
  });

  it("Android: a kids link from the referrer only opens the confirm screen (MOB-SEC-1)", async () => {
    onPlatform({ OS: "android" });
    app.getInstallReferrerAsync.mockResolvedValue(
      "mt_link=%2Fkids%2Flink%3Ftoken%3Dmtl_abcdefghijklmnop1234&utm_source=qr",
    );
    await renderWithTheme(<DeferredInviteHost />);

    // The host only routes; `/kids/link` waits for the user's tap before redeeming
    // (asserted in kids-link-confirm.test.tsx). Nothing is stored for the child here.
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith("/kids/link?token=mtl_abcdefghijklmnop1234"),
    );
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem("@munib_tracker_circle_child_session_v1")).toBeNull();
  });

  it("iOS: offers Paste, then opens the pasted invite", async () => {
    onPlatform({ OS: "ios" });
    clipboard.hasStringAsync.mockResolvedValue(true);
    clipboard.getStringAsync.mockResolvedValue(
      "Join our group khatm: https://my.munibtracker.app/circle/join/ABCDEFGH23",
    );
    await renderWithTheme(<DeferredInviteHost />);

    expect(await screen.findByText(t("deferredInvite.title"))).toBeTruthy();
    // Nothing is read until the user taps Paste.
    expect(clipboard.getStringAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(t("deferredInvite.paste")));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/circle/join/ABCDEFGH23"));
  });

  it("does nothing for users who already finished onboarding", async () => {
    onPlatform({ OS: "android" });
    app.getInstallReferrerAsync.mockResolvedValue("mt_link=%2Fcircle%2Fjoin%2FABCDEFGH23");
    // Persisted: the test providers reload preferences from storage on mount.
    await PreferencesRepository.patchLocal({ hasCompletedOnboarding: true });
    await setPreferences({ hasCompletedOnboarding: true });
    await renderWithTheme(<DeferredInviteHost />);

    await act(async () => {});
    expect(app.getInstallReferrerAsync).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("renders nothing on web", async () => {
    onPlatform({ OS: "web" });
    await renderWithTheme(<DeferredInviteHost />);
    await act(async () => {});
    expect(app.getInstallationTimeAsync).not.toHaveBeenCalled();
  });
  it("iOS 16+: the system Paste button opens the pasted invite", async () => {
    onPlatform({ OS: "ios" });
    mockPasteButton = true;
    mockPasteData = { type: "text", text: "https://my.munibtracker.app/kids/link?token=mtl_abc" };
    // `hasUrlAsync` is unavailable on some OS versions — fall back to the string check.
    clipboard.hasUrlAsync.mockRejectedValue(new Error("unavailable"));
    clipboard.hasStringAsync.mockResolvedValue(true);
    await renderWithTheme(<DeferredInviteHost />);

    await fireEvent.press(await screen.findByTestId("deferred-invite-paste"));
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith("/kids/link?token=mtl_abc"),
    );
    expect(clipboard.getStringAsync).not.toHaveBeenCalled();
  });

  it("iOS: pasting something that isn't an invite closes the sheet with a hint", async () => {
    onPlatform({ OS: "ios" });
    mockPasteButton = true;
    mockPasteData = { type: "image" };
    clipboard.hasUrlAsync.mockResolvedValue(true);
    await renderWithTheme(<DeferredInviteHost />);

    await fireEvent.press(await screen.findByTestId("deferred-invite-paste"));
    expect(mockToast.info).toHaveBeenCalledWith(t("deferredInvite.notALink"));
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("iOS: Not now dismisses without reading the clipboard", async () => {
    onPlatform({ OS: "ios" });
    clipboard.hasStringAsync.mockResolvedValue(true);
    await renderWithTheme(<DeferredInviteHost />);

    await fireEvent.press(await screen.findByText(t("deferredInvite.notNow")));
    await act(async () => {});
    expect(clipboard.getStringAsync).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("leaves a real cold-start link alone", async () => {
    onPlatform({ OS: "android" });
    app.getInstallReferrerAsync.mockResolvedValue("mt_link=%2Fcircle%2Fjoin%2FABCDEFGH23");
    linking.getInitialURL.mockResolvedValue("munib-tracker://quran/2");
    linking.parse.mockReturnValue({ path: "quran/2" } as ReturnType<typeof Linking.parse>);
    await renderWithTheme(<DeferredInviteHost />);

    await waitFor(() => expect(linking.parse).toHaveBeenCalled());
    await act(async () => {});
    expect(app.getInstallReferrerAsync).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("treats a launch URL without a path as no link", async () => {
    onPlatform({ OS: "android" });
    app.getInstallReferrerAsync.mockResolvedValue("mt_link=%2Fcircle%2Fjoin%2FABCDEFGH23");
    linking.getInitialURL.mockResolvedValue("munib-tracker://");
    await renderWithTheme(<DeferredInviteHost />);

    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/circle/join/ABCDEFGH23"));
  });

  it("renders nothing on TV", async () => {
    onPlatform({ OS: "android", isTV: true });
    await renderWithTheme(<DeferredInviteHost />);
    await act(async () => {});
    expect(app.getInstallationTimeAsync).not.toHaveBeenCalled();
  });
});
