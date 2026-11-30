import { act, fireEvent, renderHook, screen, within } from "@testing-library/react-native";
import { type ReactNode, useState } from "react";
import { AccessibilityInfo, Pressable, Text, View } from "react-native";

import {
  TOAST_ACTION_DURATION_MS,
  type ToastContextValue,
  ToastHost,
  ToastProvider,
  useToast,
  useToastOutlet,
} from "@/providers/toast-provider";
import { renderWithTheme, ThemeWrapper } from "@/test-support/render";

jest.mock("@/lib/haptics", () => ({ triggerHaptic: jest.fn() }));

let api: ToastContextValue | null = null;

function CaptureToast() {
  api = useToast();
  return null;
}

/** A sheet-like outlet: registers while open and draws toasts in its own host. */
function Outlet({ initiallyOpen = true }: { initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const outletId = useToastOutlet(open);
  return (
    <View testID="outlet">
      <Text testID="outlet-id">{outletId ?? "none"}</Text>
      <Pressable accessibilityRole="button" onPress={() => setOpen((o) => !o)}>
        <Text>Toggle outlet</Text>
      </Pressable>
      {outletId ? <ToastHost outletId={outletId} /> : null}
    </View>
  );
}

function Harness({ children, root = true }: { children?: ReactNode; root?: boolean }) {
  return (
    <ThemeWrapper>
      <ToastProvider>
        <CaptureToast />
        {children}
        {root ? (
          <View testID="root">
            <ToastHost />
          </View>
        ) : null}
      </ToastProvider>
    </ThemeWrapper>
  );
}

async function showToast(title: string, options?: Parameters<ToastContextValue["show"]>[1]) {
  await act(async () => {
    api?.show(title, options);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  api = null;
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("useToastOutlet", () => {
  it("returns null outside a ToastProvider", async () => {
    const { result } = await renderHook(() => useToastOutlet(true));
    expect(result.current).toBeNull();
  });

  it("returns null while inactive", async () => {
    await renderWithTheme(
      <Harness>
        <Outlet initiallyOpen={false} />
      </Harness>,
    );
    expect(screen.getByTestId("outlet-id")).toHaveTextContent("none");
  });

  it("the open outlet draws the toasts instead of the root host", async () => {
    await renderWithTheme(
      <Harness>
        <Outlet />
      </Harness>,
    );
    expect(screen.getByTestId("outlet-id")).not.toHaveTextContent("none");
    await showToast("Saved");
    expect(within(screen.getByTestId("outlet")).getByText("Saved")).toBeTruthy();
    expect(within(screen.getByTestId("root")).queryByText("Saved")).toBeNull();
  });

  it("closing the outlet hands the toasts back to the root host", async () => {
    await renderWithTheme(
      <Harness>
        <Outlet />
      </Harness>,
    );
    await showToast("Saved");
    await fireEvent.press(screen.getByRole("button", { name: "Toggle outlet" }));
    expect(screen.getByTestId("outlet-id")).toHaveTextContent("none");
    expect(within(screen.getByTestId("root")).getByText("Saved")).toBeTruthy();
  });

  it("an outlet draws nothing while the root host is unmounted (PIN lock)", async () => {
    await renderWithTheme(
      <Harness root={false}>
        <Outlet />
      </Harness>,
    );
    await showToast("Hidden behind the lock");
    expect(screen.queryByText("Hidden behind the lock")).toBeNull();
  });
});

describe("screen reader state", () => {
  it("survives a failed screen-reader query", async () => {
    jest
      .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
      .mockRejectedValueOnce(new Error("unavailable"));
    await renderWithTheme(<Harness />);
    await act(async () => {});
    await showToast("Marked Fajr", { action: { label: "Undo", onPress: jest.fn() } });
    await act(async () => {
      jest.advanceTimersByTime(TOAST_ACTION_DURATION_MS + 100);
    });
    // Screen reader treated as off: the action toast times out as usual.
    expect(screen.queryByText("Marked Fajr")).toBeNull();
  });

  it("follows the screen reader being switched on later", async () => {
    let onChange: ((value: boolean) => void) | undefined;
    jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((
      event: string,
      handler: (value: boolean) => void,
    ) => {
      if (event === "screenReaderChanged") onChange = handler;
      return { remove: jest.fn() };
    }) as typeof AccessibilityInfo.addEventListener);
    await renderWithTheme(<Harness />);
    await act(async () => {});
    await act(async () => onChange?.(true));
    await showToast("Marked Fajr", { action: { label: "Undo", onPress: jest.fn() } });
    await act(async () => {
      jest.advanceTimersByTime(TOAST_ACTION_DURATION_MS * 3);
    });
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });
});
