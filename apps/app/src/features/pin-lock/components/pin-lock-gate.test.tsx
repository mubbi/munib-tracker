import { act, fireEvent, screen } from "@testing-library/react-native";

import { PinLockGate } from "@/features/pin-lock/components/pin-lock-gate";
import type { PinLockContextValue } from "@/features/pin-lock/providers/pin-lock-provider";
import { pressPinDigits } from "@/test-support/pin-lock";
import { renderWithTheme } from "@/test-support/render";

let mockPinLock: Partial<PinLockContextValue> = {};

jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  usePinLock: () => mockPinLock,
}));

/** Renders the gate over a locked, ready PIN state with `overrides` applied. */
async function renderGate(overrides: Partial<PinLockContextValue> = {}) {
  mockPinLock = {
    isReady: true,
    isLocked: true,
    hasStoredPin: true,
    pinSetupRequired: false,
    unlock: jest.fn(async () => true),
    unlockWithBiometrics: jest.fn(async () => true),
    biometricsAvailable: false,
    biometricUnlockLabelKey: "pinLock.unlockWithBiometrics",
    unlockError: null,
    unlockErrorParams: null,
    clearUnlockError: jest.fn(),
    isLockedOut: false,
    lockoutUntil: null,
    enablePin: jest.fn(async () => true),
    ...overrides,
  };
  await renderWithTheme(<PinLockGate />);
  return mockPinLock;
}

describe("PinLockGate", () => {
  it.each([
    ["not ready", { isReady: false, pinSetupRequired: true }],
    ["unlocked", { isLocked: false }],
    ["without a stored PIN", { hasStoredPin: false }],
  ])("renders no overlay when %s", async (_case, overrides) => {
    await renderGate(overrides);
    expect(screen.queryByText("Enter PIN")).toBeNull();
    expect(screen.queryByText("Set PIN")).toBeNull();
  });

  it("unlocks with the entered PIN", async () => {
    const { unlock } = await renderGate();
    await pressPinDigits("123456");
    expect(unlock).toHaveBeenCalledWith("123456");
  });

  it.each([
    ["a plain error", { unlockError: "pinLock.wrongPin" }, "Wrong PIN. Try again."],
    [
      "an interpolated error",
      { unlockError: "pinLock.wrongPinAttemptsRemaining", unlockErrorParams: { count: 3 } },
      "Wrong PIN. 3 attempts left before lockout.",
    ],
  ])("translates %s", async (_case, overrides, text) => {
    await renderGate(overrides);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it("shows the mandatory PIN setup when required", async () => {
    await renderGate({ isLocked: false, pinSetupRequired: true });
    expect(screen.getByText("Set PIN")).toBeTruthy();
    expect(screen.queryByLabelText("Close")).toBeNull();
  });

  it("saves the PIN chosen in the setup overlay", async () => {
    const { enablePin } = await renderGate({ isLocked: false, pinSetupRequired: true });
    await pressPinDigits("121212");
    await pressPinDigits("121212");
    expect(enablePin).toHaveBeenCalledWith("121212");
    expect(await screen.findByText("PIN saved")).toBeTruthy();
  });
  describe("when the web PIN record can't be opened", () => {
    it("stays locked and offers only a confirmed reset when the record is unreadable", async () => {
      const resetUnreadableAppLock = jest.fn(async () => true);
      await renderGate({ pinRecordProblem: "unreadable", resetUnreadableAppLock });

      expect(
        screen.getByText(
          "Your PIN can't be read on this device any more. Reset App lock to continue.",
        ),
      ).toBeTruthy();
      expect(screen.queryByText("Enter PIN")).toBeNull();

      await fireEvent.press(screen.getByRole("button", { name: "Reset App lock" }));
      expect(resetUnreadableAppLock).not.toHaveBeenCalled();
      expect(screen.getByText(/erases Munib Tracker's data stored in this browser/)).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: "Erase and reset" }));
      expect(resetUnreadableAppLock).toHaveBeenCalledTimes(1);
    });

    it("cancelling the reset erases nothing", async () => {
      const resetUnreadableAppLock = jest.fn(async () => true);
      await renderGate({ pinRecordProblem: "unreadable", resetUnreadableAppLock });
      await fireEvent.press(screen.getByRole("button", { name: "Reset App lock" }));
      await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
      expect(resetUnreadableAppLock).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Reset App lock" })).toBeTruthy();
    });

    it("offers Try again when the record can't be checked right now", async () => {
      const retryPinRecord = jest.fn(async () => undefined);
      await renderGate({ pinRecordProblem: "unavailable", retryPinRecord });
      await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
      expect(retryPinRecord).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Reset App lock" })).toBeNull();
    });

    it("marks the lock as a modal dialog for assistive tech", async () => {
      await renderGate();
      const [dialog] = screen.container.queryAll((node) => node.props.role === "dialog");
      expect(dialog?.props).toEqual(
        expect.objectContaining({
          "aria-modal": true,
          "aria-label": "App lock",
          accessibilityViewIsModal: true,
        }),
      );
    });
  });
});

describe("PinLockGate lockout countdown", () => {
  afterEach(() => jest.useRealTimers());

  it("counts the lockout down on the lock screen itself", async () => {
    jest.useFakeTimers({ now: 5_000_000 });
    await renderGate({
      isLockedOut: true,
      lockoutUntil: 5_000_000 + 65_000,
      unlockError: "pinLock.lockedOut",
    });
    expect(screen.getByText("Try again in 1 min 5 sec")).toBeTruthy();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByText("Try again in 55 sec")).toBeTruthy();
  });
});
