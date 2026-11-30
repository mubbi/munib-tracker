import { act, fireEvent, screen } from "@testing-library/react-native";

import { PinLockScreen } from "@/features/pin-lock/components/pin-lock-screen";
import { deferred } from "@/test-support/async";
import { ancestorProps } from "@/test-support/fiber";
import { pinKeypadHandlers, pressPinDigits } from "@/test-support/pin-lock";
import { renderWithTheme } from "@/test-support/render";

type Props = Parameters<typeof PinLockScreen>[0];

async function renderLockScreen(props: Partial<Props> = {}) {
  const { onUnlock = jest.fn(async (_pin: string) => true), ...rest } = props;
  const onClearError = jest.fn();
  await renderWithTheme(
    <PinLockScreen onUnlock={onUnlock} onClearError={onClearError} {...rest} />,
  );
  return { onUnlock, onClearError };
}

describe("PinLockScreen guards the keypad never lets through", () => {
  it("ignores keys while locked out", async () => {
    const { onUnlock, onClearError } = await renderLockScreen({
      isLockedOut: true,
      lockoutRemainingMs: 5_000,
    });
    await act(async () => {
      pinKeypadHandlers().onDigit("1");
      pinKeypadHandlers().onBackspace();
    });
    expect(onUnlock).not.toHaveBeenCalled();
    expect(onClearError).not.toHaveBeenCalled();
  });

  it("ignores extra digits once a full PIN unlocked", async () => {
    const { onUnlock, onClearError } = await renderLockScreen();
    await pressPinDigits("123456");
    expect(onUnlock).toHaveBeenCalledTimes(1);

    await act(async () => {
      pinKeypadHandlers().onDigit("7");
    });
    expect(onUnlock).toHaveBeenCalledTimes(1);
    expect(onClearError).toHaveBeenCalledTimes(7);
  });

  it("doesn't start a second biometric check while one runs", async () => {
    const pending = deferred<boolean>();
    const onBiometricUnlock = jest.fn(() => pending.promise);
    await renderLockScreen({ biometricsAvailable: true, onBiometricUnlock });
    await fireEvent.press(screen.getByLabelText("Use biometrics"));

    const button = ancestorProps<{ onPress: () => void }>(
      screen.getByLabelText("Verifying…"),
      (props) => props.scaleTo === 0.97 && typeof props.onPress === "function",
    );
    await act(async () => {
      button.onPress();
    });
    expect(onBiometricUnlock).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(false);
      await pending.promise;
    });
  });
});
