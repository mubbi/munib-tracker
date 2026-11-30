import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import * as registry from "@/lib/settings/registry";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import {
  mockNotificationsOs,
  resetSwitchableNotificationsPlatformMock,
} from "@/test-support/mocks/notifications-platform";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { resetPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { NotificationsMasterControl } from "./notifications-master";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const mockEnable = jest.fn();
const mockDisable = jest.fn(async () => undefined);
jest.mock("@/lib/settings/actions", () => ({
  enableNotifications: (...args: unknown[]) => mockEnable(...args),
  disableNotifications: () => mockDisable(),
}));

const mockWebRequest = Promise.resolve("granted");
const mockBeginWeb = jest.fn(() => mockWebRequest);
jest.mock("@/lib/notifications/web-environment", () => ({
  ...jest.requireActual("@/lib/notifications/web-environment"),
  beginWebNotificationPermissionRequest: () => mockBeginWeb(),
}));

jest.mock(
  "@/lib/notifications/platform",
  () => require("@/test-support/mocks/notifications-platform").switchableNotificationsPlatformMock,
);

const ID = "notifications.master";
const realGetSetting = registry.getSetting;

async function renderMaster() {
  await renderWithTheme(<NotificationsMasterControl settingId={ID} />);
  return screen.getByRole("switch", { name: en.notif.master });
}

beforeEach(() => {
  mockEnable.mockReset();
  mockDisable.mockClear();
  mockBeginWeb.mockClear();
  resetSwitchableNotificationsPlatformMock();
  resetAuthMock();
  resetToastMock();
});

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("NotificationsMasterControl", () => {
  it("shows the master switch with its subtitle, off by default", async () => {
    const toggle = await renderMaster();

    expect(screen.getByText(en.notif.masterSub)).toBeTruthy();
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
  });

  it("omits the subtitle when the setting has none", async () => {
    jest.spyOn(registry, "getSetting").mockImplementation((id) => {
      const def = realGetSetting(id);
      return id === ID && def ? { ...def, subtitleKey: undefined } : def;
    });
    await renderMaster();

    expect(screen.queryByText(en.notif.masterSub)).toBeNull();
  });

  it("enables through enableNotifications with the session token and stays quiet when granted", async () => {
    setMockAuth({ session: { accessToken: "tok" }, isAuthenticated: true, isGuest: false });
    mockEnable.mockResolvedValue({ granted: true });

    await fireEvent.press(await renderMaster());

    await waitFor(() =>
      expect(mockEnable).toHaveBeenCalledWith({ webPermissionRequest: null, accessToken: "tok" }),
    );
    expect(mockBeginWeb).not.toHaveBeenCalled();
    expect(mockToast.warning).not.toHaveBeenCalled();
    expect(mockToast.info).not.toHaveBeenCalled();
  });

  it("starts the browser permission prompt inside the tap on web (guest: no token)", async () => {
    mockNotificationsOs.current = "web";
    mockEnable.mockResolvedValue({ granted: true });

    await fireEvent.press(await renderMaster());

    await waitFor(() =>
      expect(mockEnable).toHaveBeenCalledWith({
        webPermissionRequest: mockWebRequest,
        accessToken: undefined,
      }),
    );
    expect(mockBeginWeb).toHaveBeenCalledTimes(1);
  });

  it("warns with the Settings hint when permission is denied", async () => {
    mockEnable.mockResolvedValue({ granted: false, reason: "permission_denied" });

    await fireEvent.press(await renderMaster());

    await waitFor(() =>
      expect(mockToast.warning).toHaveBeenCalledWith(
        en.notif.permissionDenied,
        en.notif.openSettingsHint,
      ),
    );
  });

  it("explains where reminders work when notifications are unsupported", async () => {
    mockEnable.mockResolvedValue({ granted: false, reason: "unsupported" });

    await fireEvent.press(await renderMaster());

    await waitFor(() =>
      expect(mockToast.info).toHaveBeenCalledWith(
        en.notif.unsupportedTitle,
        en.notifCenter.webNote,
      ),
    );
  });

  it("notes a dismissed permission prompt", async () => {
    mockEnable.mockResolvedValue({ granted: false, reason: "dismissed" });

    await fireEvent.press(await renderMaster());

    await waitFor(() => expect(mockToast.info).toHaveBeenCalledWith(en.notif.permissionDismissed));
  });

  it("turns notifications off through the setting without asking for permission", async () => {
    jest.spyOn(registry, "getSetting").mockImplementation((id) => {
      const def = realGetSetting(id);
      return id === ID && def ? { ...def, read: () => true } : def;
    });
    const toggle = await renderMaster();
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));

    await fireEvent.press(toggle);

    await waitFor(() => expect(mockDisable).toHaveBeenCalledTimes(1));
    expect(mockEnable).not.toHaveBeenCalled();
  });
});
