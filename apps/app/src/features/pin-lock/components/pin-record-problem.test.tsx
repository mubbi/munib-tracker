import { act, fireEvent, screen } from "@testing-library/react-native";

import { PinRecordProblem } from "@/features/pin-lock/components/pin-record-problem";
import { deferred } from "@/test-support/async";
import { renderWithTheme } from "@/test-support/render";

type Props = Parameters<typeof PinRecordProblem>[0];

const FAILED = "That didn't work. Try again.";

async function renderProblem(props: Partial<Props> = {}) {
  const onRetry = jest.fn(async () => undefined);
  const onReset = jest.fn(async () => true);
  await renderWithTheme(
    <PinRecordProblem problem="unreadable" onRetry={onRetry} onReset={onReset} {...props} />,
  );
  return { onRetry, onReset };
}

describe("PinRecordProblem", () => {
  it("can't be checked right now: retries, never reports a retry as failed", async () => {
    const pending = deferred<void>();
    const onRetry = jest.fn(() => pending.promise);
    await renderProblem({ problem: "unavailable", onRetry });
    expect(
      screen.getByText("Your PIN can't be checked right now. Try again in a moment."),
    ).toBeTruthy();
    expect(screen.queryByText("Reset App lock")).toBeNull();

    await fireEvent.press(screen.getByText("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    expect(screen.queryByText(FAILED)).toBeNull();
  });

  it("unreadable: asks for confirmation before resetting, and can back out", async () => {
    const { onReset } = await renderProblem();
    expect(
      screen.getByText(
        "Your PIN can't be read on this device any more. Reset App lock to continue.",
      ),
    ).toBeTruthy();

    await fireEvent.press(screen.getByText("Reset App lock"));
    expect(screen.getByText("Erase and reset")).toBeTruthy();
    expect(onReset).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Cancel"));
    expect(screen.queryByText("Erase and reset")).toBeNull();
    expect(screen.getByText("Reset App lock")).toBeTruthy();
  });

  it("shows a failure when the reset doesn't go through, and clears it on the next try", async () => {
    const onReset = jest.fn(async () => false);
    await renderProblem({ onReset });
    await fireEvent.press(screen.getByText("Reset App lock"));

    await act(async () => {
      await fireEvent.press(screen.getByText("Erase and reset"));
    });
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText(FAILED)).toBeTruthy();

    onReset.mockResolvedValueOnce(true);
    await act(async () => {
      await fireEvent.press(screen.getByText("Erase and reset"));
    });
    expect(onReset).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(FAILED)).toBeNull();
  });
});
