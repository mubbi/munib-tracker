import { fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { AppLockRow, BiometricUnlockRow, VoiceShortcutsRow } from "./link-rows";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const mockSetBiometricUnlockEnabled = jest.fn();
const mockPin = {
  isPinEnabled: false,
  biometricsSupported: true,
  biometricUnlockEnabled: true,
  biometricUnlockLabelKey: "settingsStep4.biometric.title",
};
jest.mock("@/features/pin-lock", () => ({
  usePinLock: () => ({ ...mockPin, setBiometricUnlockEnabled: mockSetBiometricUnlockEnabled }),
}));

beforeEach(() => {
  resetExpoRouterMock();
  mockSetBiometricUnlockEnabled.mockClear();
  Object.assign(mockPin, {
    isPinEnabled: false,
    biometricsSupported: true,
    biometricUnlockEnabled: true,
  });
});

describe("AppLockRow", () => {
  it.each([
    [false, en.common.off],
    [true, en.common.on],
  ])("shows the PIN state (enabled=%s) as %s and opens the app-lock screen", async (on, value) => {
    mockPin.isPinEnabled = on;
    await renderWithTheme(<AppLockRow />);

    expect(screen.getByText(en.settings.appLockSub)).toBeTruthy();
    expect(screen.getByTestId("this-device-badge")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: `${en.settings.appLock}, ${value}` }));

    expect(mockRouter.push).toHaveBeenCalledWith("/settings/app-lock");
  });
});

describe("VoiceShortcutsRow", () => {
  const onPlatform = usePlatformSwitch();

  it("names Siri on iOS and opens the voice-shortcuts screen", async () => {
    onPlatform({ OS: "ios" });
    await renderWithTheme(<VoiceShortcutsRow />);

    expect(screen.getByText(en.externalCommands.settingsSubtitleIos)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: en.externalCommands.titleIos }));

    expect(mockRouter.push).toHaveBeenCalledWith("/settings/voice-shortcuts");
  });

  it("names Google Assistant on Android", async () => {
    onPlatform({ OS: "android" });
    await renderWithTheme(<VoiceShortcutsRow />);

    expect(screen.getByText(en.externalCommands.titleAndroid)).toBeTruthy();
    expect(screen.getByText(en.externalCommands.settingsSubtitleAndroid)).toBeTruthy();
  });
});

describe("BiometricUnlockRow", () => {
  it("is hidden while no PIN is set", async () => {
    await renderWithTheme(<BiometricUnlockRow />);
    expect(screen.queryByText(en.settingsStep4.biometric.title)).toBeNull();
  });

  it("is hidden when the device has no enrolled biometrics", async () => {
    Object.assign(mockPin, { isPinEnabled: true, biometricsSupported: false });
    await renderWithTheme(<BiometricUnlockRow />);
    expect(screen.queryByText(en.settingsStep4.biometric.title)).toBeNull();
  });

  it("toggles biometric unlock when a PIN and biometrics are available", async () => {
    mockPin.isPinEnabled = true;
    await renderWithTheme(<BiometricUnlockRow />);

    const toggle = screen.getByRole("switch", { name: en.settingsStep4.biometric.title });
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(screen.getByText(en.settingsStep4.biometric.subtitle)).toBeTruthy();
    await fireEvent.press(toggle);

    expect(mockSetBiometricUnlockEnabled).toHaveBeenCalledWith(false);
  });
});
