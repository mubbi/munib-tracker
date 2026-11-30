import { act, screen } from "@testing-library/react-native";

import { VerifyPinModal } from "@/features/pin-lock/components/verify-pin-modal";
import { deferred } from "@/test-support/async";
import { pinKeypadHandlers, pressPinDigits } from "@/test-support/pin-lock";
import { renderWithTheme } from "@/test-support/render";

describe("VerifyPinModal while verifying", () => {
  it("ignores keys the spinner-swapped keypad could still forward", async () => {
    const pending = deferred<boolean>();
    const onVerify = jest.fn(() => pending.promise);
    const onClose = jest.fn();
    await renderWithTheme(<VerifyPinModal visible onClose={onClose} onVerify={onVerify} />);
    await pressPinDigits("000000");
    expect(screen.getByText("Verifying…")).toBeTruthy();

    await act(async () => {
      pinKeypadHandlers().onDigit("1");
      pinKeypadHandlers().onBackspace();
    });
    expect(onVerify).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Verifying…")).toBeTruthy();

    await act(async () => {
      pending.resolve(true);
      await pending.promise;
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
