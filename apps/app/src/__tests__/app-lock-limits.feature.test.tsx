import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import AppLockScreen from "@/app/settings/app-lock";
import { DB_KEYS } from "@/db/keys";
import { pressPinDigits } from "@/test-support/pin-lock";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithProviders } from "@/test-support/render";

jest.mock("expo-router", () => ({
  ...require("@/test-support/mocks/expo-router").expoRouterMock,
  Redirect: require("@/test-support/mocks/expo-router").MockRedirect,
}));
jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock(
  "@/providers/app-version-provider",
  () => require("@/test-support/mocks/app-version-provider").appVersionProviderMock,
);
jest.mock("@/lib/notifications/platform", () => ({
  ...jest.requireActual("@/lib/notifications/platform"),
  isExpoGo: () => false,
}));
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
// The web keypad listens on window (absent in Jest); keyboard entry has its own suite.
jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);

const mockToast = { success: jest.fn(), error: jest.fn(), info: jest.fn() };
jest.mock("@/providers/toast-provider", () => ({
  ...jest.requireActual("@/providers/toast-provider"),
  useToast: () => mockToast,
}));

const mockPinLock = {
  isReady: true,
  isPinEnabled: false,
  hasStoredPin: false,
  enablePin: jest.fn(async () => true),
  disablePin: jest.fn(async () => true),
  setPin: jest.fn(async () => true),
  unlock: jest.fn(async () => true),
  lockTimeoutMs: 60_000,
  setLockTimeoutMs: jest.fn(),
  biometricsAvailable: false,
  biometricsSupported: false,
  biometricUnlockEnabled: false,
  setBiometricUnlockEnabled: jest.fn(),
  biometricUnlockLabelKey: "pinLock.unlockWithBiometrics",
  isSupported: true,
  webSessionOnly: false,
};
jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  ...jest.requireActual("@/features/pin-lock/providers/pin-lock-provider"),
  usePinLock: () => mockPinLock,
}));
jest.mock("@/features/pin-lock", () => ({
  ...jest.requireActual("@/features/pin-lock"),
  usePinLock: () => mockPinLock,
}));

const TITLE = "What changes with App lock";
const ROW = "What App lock changes";
const IOS_ONLY = [
  "The app is hidden in the app switcher.",
  "Siri and Shortcuts can't mark Salah. They ask you to open the app instead.",
  "Apple Watch can't mark Salah. It shows “Open Munib Tracker on your phone to mark”.",
  "A reminder's “Mark prayed” button also asks you to unlock your iPhone first.",
];
const ANDROID_ONLY = [
  "The app is hidden in recent apps, and screenshots and screen recordings of it are blocked.",
  "Wear OS watches can't mark Salah. They show “Open Munib Tracker on your phone to mark”.",
];
const SHARED = [
  "Munib Tracker asks for your PIN when you open it.",
  "If a mark arrives while the app is locked, it waits and is added after you enter your PIN.",
];

function appLockOn(on: boolean) {
  mockPinLock.isPinEnabled = on;
  mockPinLock.hasStoredPin = on;
}

async function openScreen() {
  await renderWithProviders(<AppLockScreen />);
  // Let the one-time notice check (AsyncStorage) settle.
  await act(async () => {});
}

const noticeSeen = async () => AsyncStorage.getItem(DB_KEYS.appLockLimitsNoticeSeen);

describe("What App Lock changes", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(async () => {
    jest.clearAllMocks();
    appLockOn(false);
    mockPinLock.isSupported = true;
    mockPinLock.webSessionOnly = false;
    await AsyncStorage.clear();
  });

  describe("on web", () => {
    const WEB_ONLY = [
      "Munib Tracker asks for your PIN each time you open it, and when you come back to its tab after the lock time you choose.",
      "While its tab is in the background, the app's content is hidden.",
      "The PIN works only in this browser on this device.",
      "In a browser, App lock keeps other people who use this computer out. It can't protect against harmful browser extensions or other software on the computer.",
    ];

    it("offers App Lock and explains what it does in a browser", async () => {
      onPlatform({ OS: "web" });
      await openScreen();

      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));

      for (const line of WEB_ONLY) expect(screen.getByText(line)).toBeTruthy();
      for (const line of [...IOS_ONLY, ...ANDROID_ONLY, ...SHARED]) {
        expect(screen.queryByText(line)).toBeNull();
      }
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      expect(screen.getByText("Choose a 6-digit PIN to lock the app")).toBeTruthy();
    });

    it("explains a private window instead of offering a PIN it couldn't check later", async () => {
      onPlatform({ OS: "web" });
      mockPinLock.isSupported = false;
      mockPinLock.webSessionOnly = true;
      await openScreen();

      expect(screen.getByText("Not available in a private window")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Enable app lock" })).toBeNull();
    });

    it("isn't offered in a browser without WebCrypto", async () => {
      onPlatform({ OS: "web" });
      mockPinLock.isSupported = false;
      await openScreen();
      expect(screen.queryByRole("button", { name: "Enable app lock" })).toBeNull();
    });
  });

  it("stays unavailable on TV", async () => {
    onPlatform({ OS: "android", isTV: true });
    mockPinLock.isSupported = false;
    await openScreen();
    expect(screen.queryByRole("button", { name: "Enable app lock" })).toBeNull();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  describe("when turning App Lock on", () => {
    it("explains the changes before the PIN is set", async () => {
      onPlatform({ OS: "ios" });
      await openScreen();

      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));

      expect(screen.getByText(TITLE)).toBeTruthy();
      for (const line of [...SHARED, ...IOS_ONLY]) expect(screen.getByText(line)).toBeTruthy();
      expect(screen.queryByText("Choose a 6-digit PIN to lock the app")).toBeNull();
      expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityHint).toBe(
        "Goes on to choosing your PIN",
      );
    });

    it("cancelling enables nothing", async () => {
      onPlatform({ OS: "ios" });
      await openScreen();
      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));

      const cancel = screen.getByRole("button", { name: "Cancel" });
      expect(cancel.props.accessibilityHint).toBe("Closes without turning on App lock");
      await fireEvent.press(cancel);

      expect(screen.queryByText(TITLE)).toBeNull();
      expect(screen.queryByText("Choose a 6-digit PIN to lock the app")).toBeNull();
      expect(mockPinLock.enablePin).not.toHaveBeenCalled();
      expect(mockToast.success).not.toHaveBeenCalled();
    });

    it("continues to the PIN keypad and remembers the user has read it", async () => {
      onPlatform({ OS: "android" });
      await openScreen();
      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));

      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

      expect(screen.getByText("Choose a 6-digit PIN to lock the app")).toBeTruthy();
      await waitFor(async () => expect(await noticeSeen()).toBe("true"));
    });

    it.each([
      ["iPhone", "ios", IOS_ONLY, ANDROID_ONLY],
      ["Android", "android", ANDROID_ONLY, IOS_ONLY],
    ] as const)("lists only what applies on %s", async (_label, os, shown, hidden) => {
      onPlatform({ OS: os });
      await openScreen();
      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));

      for (const line of [...SHARED, ...shown]) expect(screen.getByText(line)).toBeTruthy();
      for (const line of hidden) expect(screen.queryByText(line)).toBeNull();
    });

    it("starts at the keypad when changing the PIN (no disclosure)", async () => {
      onPlatform({ OS: "ios" });
      appLockOn(true);
      await AsyncStorage.setItem(DB_KEYS.appLockLimitsNoticeSeen, "true");
      await openScreen();

      await fireEvent.press(screen.getByText("Change PIN"));
      await pressPinDigits("123456");

      expect(mockPinLock.unlock).toHaveBeenCalledWith("123456");
      expect(screen.getByText("Choose a 6-digit PIN to lock the app")).toBeTruthy();
      expect(screen.queryByText(TITLE)).toBeNull();
    });
  });

  describe("on the App Lock settings screen", () => {
    it("re-opens the list from the 'What App lock changes' row", async () => {
      onPlatform({ OS: "android" });
      appLockOn(true);
      await AsyncStorage.setItem(DB_KEYS.appLockLimitsNoticeSeen, "true");
      await openScreen();
      expect(screen.queryByText(ANDROID_ONLY[0] ?? "")).toBeNull();

      await fireEvent.press(screen.getByText(ROW));

      for (const line of [...SHARED, ...ANDROID_ONLY]) expect(screen.getByText(line)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Got it" }));
      expect(screen.queryByText(ANDROID_ONLY[0] ?? "")).toBeNull();
    });

    it("offers the list before App Lock is on too", async () => {
      onPlatform({ OS: "ios" });
      await openScreen();

      await fireEvent.press(screen.getByRole("button", { name: ROW }));

      expect(screen.getByText(IOS_ONLY[0] ?? "")).toBeTruthy();
      expect(mockPinLock.enablePin).not.toHaveBeenCalled();
    });
  });

  describe("one-time notice for people who already use App Lock", () => {
    it("shows once, then never again after it is dismissed", async () => {
      onPlatform({ OS: "ios" });
      appLockOn(true);
      await openScreen();

      expect(await screen.findByText(IOS_ONLY[1] ?? "")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Got it" }));
      await waitFor(async () => expect(await noticeSeen()).toBe("true"));
      await screen.unmount();

      await openScreen();
      expect(screen.queryByText(IOS_ONLY[1] ?? "")).toBeNull();
    });

    it("isn't shown while App Lock is off", async () => {
      onPlatform({ OS: "android" });
      await openScreen();

      expect(screen.queryByText(ANDROID_ONLY[0] ?? "")).toBeNull();
      expect(await noticeSeen()).toBeNull();
    });

    it("is never shown to someone who just turned App Lock on through the disclosure", async () => {
      onPlatform({ OS: "ios" });
      await openScreen();
      await fireEvent.press(screen.getByRole("button", { name: "Enable app lock" }));
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      await screen.unmount();

      // Next visit with App Lock on: the flag from the enable flow suppresses the notice.
      appLockOn(true);
      await openScreen();
      expect(screen.queryByText(IOS_ONLY[1] ?? "")).toBeNull();
      expect(screen.getByText(ROW)).toBeTruthy();
    });
  });
});
