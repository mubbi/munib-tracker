/**
 * Profile screen: the cloud sync card (last sync, merge summary, conflicts —
 * shared `useManualSync()` runner), identity (provider chip, avatar, name) and
 * the account actions. Flows covered by `wp5i-auth-profile.test.tsx` (denied
 * photo permission, delete-account sequence, sync busy / error states) are not
 * repeated here.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen } from "@testing-library/react-native";

import ProfileScreen from "@/app/profile/index";
import i18n from "@/i18n";
import { settingHref } from "@/lib/settings/routes";
import { setDevicePreferences } from "@/stores/device-preferences-store";
import type { SyncMetadata } from "@/sync/sync-engine";
import { mockAuth, resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { resetMockWindowSize, setMockWindowSize } from "@/test-support/mocks/use-window-dimensions";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPersistedPreferences } from "@/test-support/preferences";
import { resetRemoteConfig } from "@/test-support/remote-config";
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
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "react-native/Libraries/Utilities/useWindowDimensions",
  () => require("@/test-support/mocks/use-window-dimensions").useWindowDimensionsMock,
);
jest.mock("@/features/pin-lock", () => ({
  usePinLock: () => ({ factoryResetPinLock: jest.fn() }),
}));
jest.mock("@/providers/in-app-notifications-provider", () => ({
  useInAppNotifications: () => ({ clearAll: jest.fn() }),
}));
jest.mock("@/lib/wipe-local-data", () => ({ wipeLocalDeviceData: jest.fn() }));

const mockSyncMeta: { current: SyncMetadata } = { current: {} };
jest.mock("@/sync/sync-engine", () => ({
  readSyncMetadata: jest.fn(async () => mockSyncMeta.current),
}));

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchImageLibraryAsync: jest.fn(async () => ({
    canceled: false,
    assets: [{ uri: "file:///photo.jpg" }],
  })),
}));
jest.mock("@/components/auth/social-login-buttons", () => ({
  SocialLoginButtons: require("@/test-support/mocks/stub-component").stubComponent(
    "social-login-buttons",
  ),
}));

const mockPicker = jest.requireMock("expo-image-picker") as {
  requestMediaLibraryPermissionsAsync: jest.Mock;
  launchImageLibraryAsync: jest.Mock;
};

const USER = { email: "amina@example.com", displayName: "Amina", provider: "google" };

/** A signed-in account, or a guest with `null`. */
function signIn(user: Record<string, unknown> | null = USER) {
  setMockAuth({
    user,
    session: user ? { accessToken: "tok" } : null,
    isGuest: !user,
    isAuthenticated: user != null,
  });
}

async function renderProfile() {
  await renderWithTheme(<ProfileScreen />);
  // Let the sync metadata read land.
  await act(async () => {});
}

const byLabel = (key: string, options?: Record<string, unknown>) =>
  screen.getByRole("button", { name: i18n.t(key, options) });

beforeEach(async () => {
  await AsyncStorage.clear();
  resetAuthMock();
  resetExpoRouterMock();
  resetToastMock();
  resetRemoteConfig();
  await resetPreferences();
  mockSyncMeta.current = {};
  mockPicker.requestMediaLibraryPermissionsAsync.mockClear();
  mockPicker.launchImageLibraryAsync.mockClear();
  signIn();
});

afterEach(() => resetMockWindowSize());

describe("sync card", () => {
  it("says never synced before the first sync", async () => {
    await renderProfile();
    expect(screen.getByText(i18n.t("sync.never"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("sync.mergeNoChanges"))).toBeNull();
  });

  it("says everything was up to date after a sync with nothing to merge", async () => {
    mockSyncMeta.current = {
      lastSyncedAt: new Date().toISOString(),
      lastOutcomeAt: new Date().toISOString(),
      lastPulled: 0,
      lastPushed: 0,
    };
    await renderProfile();
    expect(screen.getByText(i18n.t("sync.mergeNoChanges"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("sync.never"))).toBeNull();
  });

  it("summarises what the last sync received and sent, with resolved conflicts", async () => {
    mockSyncMeta.current = {
      lastOutcomeAt: new Date().toISOString(),
      lastPulled: 3,
      lastConflicts: 2,
      lastConflictEntities: ["dua_favorites", "future_entity_kind"],
    };
    await renderProfile();

    expect(screen.getByText(i18n.t("sync.mergeSummary", { received: 3, sent: 0 }))).toBeTruthy();
    expect(screen.getByText(i18n.t("sync.conflictsResolved", { count: 2 }))).toBeTruthy();
    // A known entity is translated; an unknown one is title-cased from its id.
    expect(
      screen.getByText(i18n.t("sync.conflictAffected", { list: "Saved duas, Future Entity Kind" })),
    ).toBeTruthy();
  });

  it("names no conflicts when the last sync had none", async () => {
    mockSyncMeta.current = { lastOutcomeAt: new Date().toISOString(), lastPushed: 1 };
    await renderProfile();
    expect(screen.getByText(i18n.t("sync.mergeSummary", { received: 0, sent: 1 }))).toBeTruthy();
    expect(screen.queryByText(/Affected/)).toBeNull();
  });

  it("refreshes the summary after a manual sync", async () => {
    await renderProfile();
    mockSyncMeta.current = { lastOutcomeAt: new Date().toISOString(), lastPushed: 4 };
    mockAuth.syncNow.mockResolvedValueOnce("ok");

    await fireEvent.press(byLabel("sync.now"));
    await act(async () => {});

    expect(mockToast.success).toHaveBeenCalledWith(i18n.t("sync.done"));
    expect(screen.getByText(i18n.t("sync.mergeSummary", { received: 0, sent: 4 }))).toBeTruthy();
  });

  it("is not shown to guests, who get the sign-in card instead", async () => {
    signIn(null);
    await renderProfile();
    expect(screen.queryByText(i18n.t("sync.title"))).toBeNull();
    expect(screen.getByText(i18n.t("profile.signInToSync"))).toBeTruthy();
    expect(screen.getByText("social-login-buttons")).toBeTruthy();
  });
});

describe("identity", () => {
  it.each([
    ["google", "profile.providerGoogle"],
    ["apple", "profile.providerApple"],
    ["facebook", "profile.providerFacebook"],
  ])("labels a %s account", async (provider, key) => {
    signIn({ ...USER, provider });
    await renderProfile();
    expect(
      screen.getByText(i18n.t("profile.signedInWith", { provider: i18n.t(key) })),
    ).toBeTruthy();
  });

  it("falls back to the email, then a generic label, without a provider or name", async () => {
    signIn({ email: "amina@example.com" });
    await renderProfile();
    expect(screen.getAllByText("amina@example.com").length).toBeGreaterThan(0);
    expect(screen.getAllByText(i18n.t("common.signedIn")).length).toBeGreaterThan(0);
  });

  it("shows the guest name for a guest", async () => {
    signIn(null);
    await renderProfile();
    expect(screen.getAllByText(i18n.t("profile.guestName")).length).toBeGreaterThan(0);
  });

  it("saves a trimmed display name", async () => {
    await renderProfile();
    await fireEvent.press(byLabel("profile.editName"));
    await fireEvent.changeText(screen.getByLabelText(i18n.t("profile.displayNameLabel")), " Zayd ");
    await fireEvent.press(byLabel("common.save"));
    expect(screen.getByText("Zayd")).toBeTruthy();
  });

  it("clears a blank name from the keyboard, falling back to the account's name", async () => {
    await setPersistedPreferences({ displayName: "Old name" });
    await renderProfile();
    await fireEvent.press(byLabel("profile.editName"));
    const field = screen.getByLabelText(i18n.t("profile.displayNameLabel"));
    await fireEvent.changeText(field, "   ");
    await fireEvent(field, "submitEditing");
    expect(screen.getByText("Amina")).toBeTruthy();
    expect(screen.queryByText("Old name")).toBeNull();
  });

  it("sets a photo from the library", async () => {
    await renderProfile();
    await fireEvent.press(byLabel("profile.addAvatar"));
    await act(async () => {});
    expect(mockPicker.launchImageLibraryAsync).toHaveBeenCalled();
    expect(byLabel("profile.changeAvatar")).toBeTruthy();
  });

  it("keeps the placeholder when the picker is cancelled", async () => {
    mockPicker.launchImageLibraryAsync.mockResolvedValueOnce({ canceled: true, assets: [] });
    await renderProfile();
    await fireEvent.press(byLabel("profile.addAvatar"));
    await act(async () => {});
    expect(byLabel("profile.addAvatar")).toBeTruthy();
  });

  describe("with a photo set", () => {
    // A device preference (B4): the photo path never syncs.
    beforeEach(() => act(() => setDevicePreferences({ avatarUri: "file:///old.jpg" })));

    it("offers to remove it", async () => {
      await renderProfile();
      await fireEvent.press(byLabel("profile.changeAvatar"));
      await fireEvent.press(byLabel("profile.removePhoto"));
      await act(async () => {});
      expect(mockToast.success).toHaveBeenCalledWith(i18n.t("profile.photoRemoved"));
      expect(byLabel("profile.addAvatar")).toBeTruthy();
    });

    it("offers to choose another, or close the menu", async () => {
      await renderProfile();
      await fireEvent.press(byLabel("profile.changeAvatar"));
      await fireEvent.press(byLabel("profile.choosePhoto"));
      await act(async () => {});
      expect(mockPicker.launchImageLibraryAsync).toHaveBeenCalled();
      expect(screen.queryByTestId("sheet")).toBeNull();

      await fireEvent.press(byLabel("profile.changeAvatar"));
      await fireEvent.press(screen.getByTestId("sheet-close"));
      expect(screen.queryByTestId("sheet")).toBeNull();
    });
  });
});

describe("account actions", () => {
  it("asks before signing out", async () => {
    await renderProfile();
    await fireEvent.press(byLabel("common.signOut"));
    expect(screen.getByText(i18n.t("profile.signOutMsg"))).toBeTruthy();
    const confirms = screen.getAllByRole("button", { name: i18n.t("common.signOut") });
    await fireEvent.press(confirms[confirms.length - 1] as never);
    expect(mockAuth.signOut).toHaveBeenCalled();
  });

  it("opens Reset app data in settings", async () => {
    await renderProfile();
    await fireEvent.press(byLabel("profile.resetData"));
    expect(mockRouter.push).toHaveBeenCalledWith(settingHref("data.resetAppData"));
  });

  it("reports a failed account deletion and keeps the device data", async () => {
    mockAuth.deleteAccount.mockResolvedValueOnce("error");
    const { wipeLocalDeviceData } = jest.requireMock("@/lib/wipe-local-data") as {
      wipeLocalDeviceData: jest.Mock;
    };
    await renderProfile();
    await fireEvent.press(byLabel("profile.deleteAccount"));
    await fireEvent.press(screen.getByText(i18n.t("profile.deleteAccountContinue")));
    await fireEvent.press(screen.getByText(i18n.t("profile.deleteAccountReasons.not_using")));
    await fireEvent.press(screen.getByText(i18n.t("profile.deleteAccountContinue")));
    await fireEvent.changeText(screen.getByLabelText("Type DELETE to confirm"), "DELETE");
    await fireEvent.press(screen.getByRole("checkbox"));
    const confirms = screen.getAllByRole("button", { name: i18n.t("profile.deleteAccount") });
    await fireEvent.press(confirms[confirms.length - 1] as never);
    await act(async () => {});

    expect(mockAuth.deleteAccount).toHaveBeenCalled();
    expect(screen.getByText(i18n.t("profile.deleteFailed"))).toBeTruthy();
    expect(wipeLocalDeviceData).not.toHaveBeenCalled();
  });

  it("goes back to Home from the header", async () => {
    await renderProfile();
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("common.goBack") }));
    expect(mockRouter.replace).toHaveBeenCalled();
  });
});

describe("on a wide window", () => {
  it("lays the account out in two columns with the same cards", async () => {
    setMockWindowSize(1400);
    await renderProfile();
    expect(screen.getByText(i18n.t("sync.title"))).toBeTruthy();
    expect(screen.getByText(i18n.t("profile.sessionTitle"))).toBeTruthy();
    expect(screen.getByText(i18n.t("profile.dangerTitle"))).toBeTruthy();
  });
});

describe("on TV", () => {
  usePlatform({ isTV: true });

  it("explains photos are phone-only and signs a guest in with the QR flow", async () => {
    signIn(null);
    await renderProfile();
    expect(screen.getByText(i18n.t("profile.tvAvatarHint"))).toBeTruthy();
    await fireEvent.press(byLabel("tv.qrTitle"));
    expect(mockRouter.push).toHaveBeenCalledWith("/login");
  });
});
