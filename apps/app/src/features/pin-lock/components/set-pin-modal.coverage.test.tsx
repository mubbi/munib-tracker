import { act, fireEvent, screen } from "@testing-library/react-native";

import { SetPinModal } from "@/features/pin-lock/components/set-pin-modal";
import { appLockLimitsFor } from "@/features/pin-lock/lib/app-lock-limits";
import { deferred } from "@/test-support/async";
import { pinKeypadHandlers, pressPinDigits } from "@/test-support/pin-lock";
import { renderWithTheme } from "@/test-support/render";

type Props = Parameters<typeof SetPinModal>[0];

const LIMITS = appLockLimitsFor({ os: "ios", tv: false });
const INTRO_TITLE = "What changes with App lock";

async function renderModal(props: Partial<Props> = {}) {
  const onClose = jest.fn();
  const onSetPin = jest.fn(async (_pin: string) => true);
  await renderWithTheme(<SetPinModal visible onClose={onClose} onSetPin={onSetPin} {...props} />);
  return { onClose, onSetPin };
}

describe("SetPinModal limits intro", () => {
  it("shows the App Lock limits first, then the PIN step on Continue", async () => {
    const onLimitsContinue = jest.fn();
    await renderModal({ limitsIntro: LIMITS, onLimitsContinue });
    expect(screen.getByText(INTRO_TITLE)).toBeTruthy();
    expect(screen.queryByLabelText("1")).toBeNull();

    await fireEvent.press(screen.getByText("Continue"));

    expect(onLimitsContinue).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Set PIN")).toBeTruthy();
    expect(screen.getByLabelText("1")).toBeTruthy();
  });

  it("continues without an onLimitsContinue callback", async () => {
    await renderModal({ limitsIntro: LIMITS });
    await fireEvent.press(screen.getByText("Continue"));
    expect(screen.getByText("Set PIN")).toBeTruthy();
  });

  it("cancelling the intro closes the modal", async () => {
    const { onClose } = await renderModal({ limitsIntro: LIMITS });
    await fireEvent.press(screen.getByText("Cancel"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("skips the intro for an empty list", async () => {
    await renderModal({ limitsIntro: [] });
    expect(screen.queryByText(INTRO_TITLE)).toBeNull();
    expect(screen.getByText("Set PIN")).toBeTruthy();
  });

  it("skips the intro when embedded", async () => {
    await renderModal({ limitsIntro: LIMITS, embedded: true });
    expect(screen.queryByText(INTRO_TITLE)).toBeNull();
    expect(screen.getByText("Set PIN")).toBeTruthy();
  });
});

describe("SetPinModal while saving", () => {
  it("ignores keys the spinner-swapped keypad could still forward", async () => {
    const pending = deferred<boolean>();
    const onSetPin = jest.fn(() => pending.promise);
    await renderModal({ onSetPin });
    await pressPinDigits("123456");
    await pressPinDigits("123456");
    expect(onSetPin).toHaveBeenCalledTimes(1);

    await act(async () => {
      pinKeypadHandlers().onDigit("1");
      pinKeypadHandlers().onBackspace();
    });
    expect(onSetPin).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(false);
      await pending.promise;
    });
  });
});
