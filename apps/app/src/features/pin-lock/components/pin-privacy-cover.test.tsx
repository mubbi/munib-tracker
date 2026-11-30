import { act, screen } from "@testing-library/react-native";

import { PinPrivacyCover } from "@/features/pin-lock/components/pin-privacy-cover";
import { shouldShowPrivacyCover } from "@/features/pin-lock/lib/pin-lock-app-state";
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
// The cover is hidden from assistive tech (the app is not on screen), so query it explicitly.
const HIDDEN = { includeHiddenElements: true } as const;

/** Renders the cover with App Lock on (ready, enabled, PIN stored) unless overridden. */
async function renderCover(overrides: Partial<PinLockContextValue> = {}) {
  mockPinLock = { isReady: true, isPinEnabled: true, hasStoredPin: true, ...overrides };
  await renderWithTheme(<PinPrivacyCover />);
}

async function emit(next: string) {
  await act(async () => {
    appState.emit(next);
  });
}

describe("shouldShowPrivacyCover", () => {
  it.each([
    ["active", false],
    ["inactive", true],
    ["background", true],
    ["unknown", false],
    [null, false],
  ] as const)("%s → %p", (state, expected) => {
    expect(shouldShowPrivacyCover(state as never)).toBe(expected);
  });
});

describe("PinPrivacyCover (MOB-SEC-9)", () => {
  usePlatform({ OS: "ios" });

  it("stays hidden while the app is active", async () => {
    await renderCover();
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();
  });

  it.each(["inactive", "background"])(
    "covers the UI when the app goes %s with App Lock on",
    async (state) => {
      await renderCover();
      await emit(state);
      expect(screen.getByTestId(COVER, HIDDEN)).toBeTruthy();
    },
  );

  it("uncovers once the app is active again", async () => {
    await renderCover();
    await emit("inactive");
    await emit("background");
    await emit("active");
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();
  });

  it("covers even over an unlocked app (the snapshot happens before the lock)", async () => {
    await renderCover({ isLocked: false });
    await emit("inactive");
    expect(screen.getByTestId(COVER, HIDDEN)).toBeTruthy();
  });

  it.each([
    ["App Lock is off", { isPinEnabled: false }],
    ["no PIN is stored", { hasStoredPin: false }],
    ["the PIN state is still loading", { isReady: false }],
  ])("never covers when %s", async (_case, overrides) => {
    await renderCover(overrides);
    await emit("inactive");
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();
  });
});

describe("PinPrivacyCover on web", () => {
  usePlatform({ OS: "web" });

  // App Lock is offered on web now: react-native-web's AppState follows the Page
  // Visibility API, so a hidden tab ("background") is covered.
  it("covers the page while its tab is hidden", async () => {
    await renderCover();
    await emit("background");
    expect(screen.getByTestId(COVER, HIDDEN)).toBeTruthy();
  });

  it("uncovers when the tab is visible again", async () => {
    await renderCover();
    await emit("background");
    await emit("active");
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();
  });
});

describe("PinPrivacyCover on TV", () => {
  usePlatform({ OS: "android", isTV: true });

  it("does nothing", async () => {
    await renderCover();
    await emit("background");
    expect(screen.queryByTestId(COVER, HIDDEN)).toBeNull();
  });
});
