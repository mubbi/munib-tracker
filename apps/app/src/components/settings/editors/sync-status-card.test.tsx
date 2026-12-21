import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { readSyncMetadata } from "@/sync/sync-engine";
import { deferred } from "@/test-support/async";
import { mockAuth, resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { resetRemoteConfig, setRemoteSwitches } from "@/test-support/remote-config";
import { renderWithTheme } from "@/test-support/render";

import { SyncNowButton, SyncStatusCard, type useManualSync } from "./sync-status-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/sync/sync-engine", () => ({ readSyncMetadata: jest.fn() }));

const NOW = new Date("2026-11-30T12:00:00.000Z");

function signIn() {
  setMockAuth({ session: { accessToken: "tok" }, isAuthenticated: true, isGuest: false });
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  resetAuthMock();
  resetToastMock();
  resetExpoRouterMock();
  resetRemoteConfig();
  jest.mocked(readSyncMetadata).mockReset();
  jest.mocked(readSyncMetadata).mockResolvedValue({} as never);
});

afterEach(() => jest.useRealTimers());

describe("SyncStatusCard", () => {
  it("sends guests to the account screen to sign in, without reading sync metadata", async () => {
    await renderWithTheme(<SyncStatusCard />);

    expect(screen.getByText(en.settings.accountGuest)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: en.profile.signInToSync }));

    expect(mockRouter.push).toHaveBeenCalledWith("/profile");
    expect(readSyncMetadata).not.toHaveBeenCalled();
    expect(screen.queryByText(en.sync.now)).toBeNull();
  });

  it("shows 'not synced yet' before the first sync and opens the account screen", async () => {
    signIn();
    await renderWithTheme(<SyncStatusCard />);

    const row = await screen.findByRole("button", {
      name: `${en.sync.lastSynced}, ${en.sync.never}`,
    });
    await fireEvent.press(row);
    expect(mockRouter.push).toHaveBeenCalledWith("/profile");
  });

  it("shows how long ago the last sync was", async () => {
    signIn();
    jest
      .mocked(readSyncMetadata)
      .mockResolvedValue({ lastSyncedAt: "2026-11-30T11:55:00.000Z" } as never);
    await renderWithTheme(<SyncStatusCard />);

    expect(await screen.findByText(/5 min/)).toBeTruthy();
  });

  it("syncs on demand, shows progress, toasts success and refreshes the label", async () => {
    signIn();
    const run = deferred<string>();
    mockAuth.syncNow.mockImplementation(() => run.promise);
    await renderWithTheme(<SyncStatusCard />);
    await waitFor(() => expect(readSyncMetadata).toHaveBeenCalledTimes(1));

    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));
    expect(screen.getByRole("button", { name: en.sync.syncing }).props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );

    jest.mocked(readSyncMetadata).mockResolvedValue({ lastSyncedAt: NOW.toISOString() } as never);
    await act(async () => run.resolve("ok"));

    expect(mockToast.success).toHaveBeenCalledWith(en.sync.done);
    expect(readSyncMetadata).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole("button", { name: en.sync.now })).toBeTruthy();
    expect(screen.queryByText(en.sync.never)).toBeNull();
  });

  it("toasts a failure when the sync reports an error", async () => {
    signIn();
    mockAuth.syncNow.mockResolvedValue("error");
    await renderWithTheme(<SyncStatusCard />);

    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(en.sync.failed));
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it("stays quiet when the sync was skipped", async () => {
    signIn();
    mockAuth.syncNow.mockResolvedValue("skipped");
    await renderWithTheme(<SyncStatusCard />);

    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));

    await waitFor(() => expect(readSyncMetadata).toHaveBeenCalledTimes(2));
    expect(mockToast.success).not.toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("says uploads are paused, and never 'backed up', while ops pause them (D85)", async () => {
    signIn();
    setRemoteSwitches({ cloud_sync_upload: false });
    mockAuth.syncNow.mockResolvedValue("ok");
    await renderWithTheme(<SyncStatusCard />);

    expect(screen.getByText(en.sync.uploadPaused)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(en.sync.uploadPausedDone));
    expect(mockToast.success).not.toHaveBeenCalledWith(en.sync.done);
  });

  it("toasts a failure when the sync throws", async () => {
    signIn();
    mockAuth.syncNow.mockRejectedValue(new Error("offline"));
    await renderWithTheme(<SyncStatusCard />);

    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(en.sync.failed));
    expect(await screen.findByRole("button", { name: en.sync.now })).toBeTruthy();
  });
});

describe("SyncNowButton", () => {
  const sync = (over: Partial<ReturnType<typeof useManualSync>> = {}) => ({
    isAuthenticated: true,
    lastSynced: "",
    syncing: false,
    runSync: jest.fn(),
    uploadPaused: false,
    ...over,
  });

  it("is a compact button when not full width", async () => {
    const value = sync();
    await renderWithTheme(<SyncNowButton sync={value} fullWidth={false} />);

    await fireEvent.press(screen.getByRole("button", { name: en.sync.now }));
    expect(value.runSync).toHaveBeenCalled();
  });
});
