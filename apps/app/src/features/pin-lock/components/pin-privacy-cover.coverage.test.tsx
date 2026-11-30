import { act, screen } from "@testing-library/react-native";
import { AppState } from "react-native";

import { PinPrivacyCover } from "@/features/pin-lock/components/pin-privacy-cover";
import type { PinLockContextValue } from "@/features/pin-lock/providers/pin-lock-provider";
import { captureAppStateListener } from "@/test-support/app-state";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

let mockPinLock: Partial<PinLockContextValue> = {};

jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  usePinLock: () => mockPinLock,
}));

const appState = captureAppStateListener();
const COVER = "pin-privacy-cover";
const HIDDEN = { includeHiddenElements: true } as const;

describe("PinPrivacyCover before the app state is known", () => {
  usePlatform({ OS: "ios" });

  let restoreCurrentState: () => void = () => {};
  beforeEach(() => {
    const original = Object.getOwnPropertyDescriptor(AppState, "currentState");
    Object.defineProperty(AppState, "currentState", { configurable: true, value: null });
    restoreCurrentState = () => {
      if (original) Object.defineProperty(AppState, "currentState", original);
      else delete (AppState as { currentState?: unknown }).currentState;
    };
  });
  afterEach(() => restoreCurrentState());

  it("treats an unknown state as active (no cover), then follows changes", async () => {
    mockPinLock = { isReady: true, isPinEnabled: true, hasStoredPin: true };
    await renderWithTheme(<PinPrivacyCover />);
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();

    await act(async () => {
      appState.emit("background");
    });
    expect(screen.getByTestId(COVER, HIDDEN)).toBeTruthy();
  });
});
