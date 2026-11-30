import { act, fireEvent, screen } from "@testing-library/react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { deferred } from "@/test-support/async";
import { pressableProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

type Props = Parameters<typeof ConfirmDialog>[0];

const renderDialog = async (props: Partial<Props> = {}) => {
  const handlers = { onConfirm: jest.fn(), onClose: jest.fn() };
  await renderWithTheme(<ConfirmDialog visible title="Delete?" {...handlers} {...props} />);
  return handlers;
};

const button = (name: string) => screen.getByRole("button", { name });
const restingStyle = (name: string) =>
  flattenStyle(
    pressableProps<{ style: (state: { pressed: boolean }) => object }>(button(name)).style({
      pressed: false,
    }),
  );
const isDisabled = (name: string) => button(name).props.accessibilityState?.disabled === true;
const isBusy = (name: string) => button(name).props.accessibilityState?.busy === true;

describe("ConfirmDialog", () => {
  it("shows the title as a heading and the optional message with default labels", async () => {
    await renderDialog({ message: "This cannot be undone" });

    expect(screen.getByRole("header", { name: "Delete?" })).toBeTruthy();
    expect(screen.getByText("This cannot be undone")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
    expect(screen.getByText("Confirm")).toBeTruthy();
  });

  it("confirms and then closes", async () => {
    const { onConfirm, onClose } = await renderDialog({ confirmLabel: "Delete" });

    await fireEvent.press(screen.getByText("Delete"));

    expect(onConfirm).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("cancels through onClose by default", async () => {
    const { onConfirm, onClose } = await renderDialog();

    await fireEvent.press(screen.getByText("Cancel"));

    expect(onClose).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("uses a dedicated cancel handler when given", async () => {
    const onCancel = jest.fn();
    const { onClose } = await renderDialog({ onCancel, cancelLabel: "Keep" });

    await fireEvent.press(screen.getByText("Keep"));

    expect(onCancel).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("paints a destructive confirm with the AA danger tokens", async () => {
    const { tokens } = (await renderHookWithTheme(() => useThemeTokens())).result.current;
    await renderDialog({ destructive: true });

    expect(restingStyle("Confirm").backgroundColor).toBe(tokens.status.danger.fill);
    expect(flattenStyle(screen.getByText("Confirm").props.style).color).toBe(
      tokens.status.danger.onFill,
    );
  });
});

describe("ConfirmDialog async confirm", () => {
  it("stays open and busy until the promise resolves, then closes", async () => {
    const work = deferred<void>();
    const onConfirm = jest.fn(() => work.promise);
    const { onClose } = await renderDialog({
      onConfirm,
      destructive: true,
      confirmLabel: "Reset",
    });

    await fireEvent.press(button("Reset"));

    expect(isBusy("Reset")).toBe(true);
    expect(isDisabled("Cancel")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // A second press while busy does nothing.
    await fireEvent.press(button("Reset"));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => work.resolve());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(isBusy("Reset")).toBe(false);
  });

  it("keeps the dialog open with an inline alert when the promise rejects", async () => {
    const work = deferred<void>();
    const onConfirm = jest.fn(() => work.promise);
    const { onClose } = await renderDialog({
      onConfirm,
      errorMessage: "Couldn't reset. Try again",
    });

    await fireEvent.press(button("Confirm"));
    await act(async () => work.reject(new Error("boom")));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Couldn't reset. Try again")).toBeTruthy();
    expect(isBusy("Confirm")).toBe(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("falls back to a generic error line", async () => {
    await renderDialog({ onConfirm: () => Promise.reject(new Error("offline")) });

    await fireEvent.press(button("Confirm"));
    await act(async () => {});

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("That didn't work. Try again.")).toBeTruthy();
  });

  it("says the action needs internet when the request never reached a server", async () => {
    await renderDialog({
      errorMessage: "Couldn't leave. Try again",
      onConfirm: () => Promise.reject(new TypeError("Network request failed")),
    });

    await fireEvent.press(button("Confirm"));
    await act(async () => {});

    expect(
      screen.getByText("This feature needs an internet connection. Connect and try again."),
    ).toBeTruthy();
    expect(screen.queryByText("Couldn't leave. Try again")).toBeNull();
  });

  it("blocks scrim dismissal while busy", async () => {
    const { onClose } = await renderDialog({ busy: true });

    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(onClose).not.toHaveBeenCalled();
    expect(isBusy("Confirm")).toBe(true);
  });
});

describe("ConfirmDialog guards", () => {
  it("keeps confirm disabled until the acknowledgement is ticked", async () => {
    const { onConfirm } = await renderDialog({
      acknowledgeLabel: "I understand this erases all data on this device",
    });

    expect(isDisabled("Confirm")).toBe(true);
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).not.toHaveBeenCalled();

    const box = screen.getByRole("checkbox", {
      name: "I understand this erases all data on this device",
    });
    expect(box.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(box);

    expect(isDisabled("Confirm")).toBe(false);
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("keeps confirm disabled until the typed word matches", async () => {
    const { onConfirm } = await renderDialog({ confirmWord: "DELETE" });

    const field = screen.getByLabelText("Type DELETE to confirm");
    await fireEvent.changeText(field, "DEL");
    expect(isDisabled("Confirm")).toBe(true);

    await fireEvent.changeText(field, " DELETE ");
    expect(isDisabled("Confirm")).toBe(false);
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("ConfirmDialog on TV", () => {
  usePlatform({ OS: "android", isTV: true });

  it("gives Cancel the initial D-pad focus, never the confirm", async () => {
    await renderDialog({ destructive: true });

    expect(button("Cancel").props.hasTVPreferredFocus).toBe(true);
    expect(button("Confirm").props.hasTVPreferredFocus).toBeFalsy();
  });

  it("keeps Cancel focusable while busy but ignores presses (focus is never dropped)", async () => {
    const { onClose } = await renderDialog({ busy: true });

    expect(isDisabled("Cancel")).toBe(false);
    expect(isBusy("Confirm")).toBe(true);
    await fireEvent.press(button("Cancel"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("reaches the acknowledgement, then an enabled confirm, with the D-pad", async () => {
    const { onConfirm } = await renderDialog({ acknowledgeLabel: "I understand" });

    const box = screen.getByRole("checkbox", { name: "I understand" });
    expect(box.props.focusable).not.toBe(false);
    expect(isDisabled("Confirm")).toBe(true);
    await fireEvent.press(box);
    expect(isDisabled("Confirm")).toBe(false);
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("ConfirmDialog confirm results", () => {
  it("closes right away when onConfirm returns a plain value", async () => {
    const { onClose } = await renderDialog({ onConfirm: jest.fn(() => "done") as never });
    await fireEvent.press(button("Confirm"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the inline failure and rethrows when onConfirm throws synchronously", async () => {
    const error = new Error("sync boom");
    const { onClose } = await renderDialog({
      errorMessage: "Couldn't delete",
      onConfirm: jest.fn(() => {
        throw error;
      }),
    });
    await expect(fireEvent.press(button("Confirm"))).rejects.toBe(error);
    // The throw aborts that act scope; flush the queued failure state.
    await act(async () => {});
    expect(screen.getByText("Couldn't delete")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ["resolves", (work: ReturnType<typeof deferred<void>>) => work.resolve()],
    ["rejects", (work: ReturnType<typeof deferred<void>>) => work.reject(new Error("late"))],
  ])("ignores a confirm that %s after unmount", async (_label, settle) => {
    const work = deferred<void>();
    const onClose = jest.fn();
    const view = await renderWithTheme(
      <ConfirmDialog visible title="Delete?" onConfirm={() => work.promise} onClose={onClose} />,
    );
    await fireEvent.press(button("Confirm"));
    await view.unmount();
    await act(async () => {
      settle(work);
      await work.promise.catch(() => undefined);
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialog visibility", () => {
  it("renders nothing while hidden", async () => {
    await renderDialog({ visible: false, message: "Hidden body" });
    expect(screen.queryByText("Hidden body")).toBeNull();
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("closes from the scrim when idle", async () => {
    const { onClose, onConfirm } = await renderDialog();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
