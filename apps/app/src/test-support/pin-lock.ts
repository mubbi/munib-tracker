import { act, fireEvent, screen } from "@testing-library/react-native";

/** Presses each digit of `digits` on the rendered `PinKeypad` (keys are labelled by digit). */
export async function pressPinDigits(digits: string): Promise<void> {
  for (const digit of digits) {
    await fireEvent.press(screen.getByLabelText(digit));
  }
}

/** Presses the keypad's backspace key. */
export async function pressPinBackspace(): Promise<void> {
  await fireEvent.press(screen.getByLabelText("Backspace"));
}

/** Fires the rendered `<Modal>`'s `onRequestClose` (Android back / iOS swipe-down). */
export async function requestModalClose(): Promise<void> {
  const [modal] = screen.container.queryAll(
    (node) => typeof node.props.onRequestClose === "function",
  );
  if (!modal) throw new Error("No <Modal> with onRequestClose is rendered");
  await act(async () => {
    modal.props.onRequestClose();
  });
}

type KeypadHandlers = { onDigit: (digit: string) => void; onBackspace: () => void };

/**
 * The rendered `PinKeypad`'s current `onDigit` / `onBackspace` — for driving a
 * screen's guards (busy, locked out) that the keypad itself never lets a press
 * through to (its keys are disabled, or swapped for a spinner while loading).
 * Call inside `act()` when the handler updates state.
 */
export function pinKeypadHandlers(): KeypadHandlers {
  for (const host of screen.container.queryAll(() => true)) {
    for (let fiber = host.unstable_fiber; fiber; fiber = fiber.return) {
      const props = fiber.memoizedProps as Partial<KeypadHandlers> | null;
      if (typeof props?.onDigit === "function" && typeof props.onBackspace === "function") {
        return props as KeypadHandlers;
      }
    }
  }
  throw new Error("No PinKeypad is rendered");
}
