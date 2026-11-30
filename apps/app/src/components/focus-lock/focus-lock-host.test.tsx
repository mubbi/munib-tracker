import { act, fireEvent, screen } from "@testing-library/react-native";

import { useForegroundInterval } from "@/hooks/use-foreground-interval";
import {
  drainNativeStatus,
  emergencyLeftNow,
  endWindowIfPrayed,
  syncNativePlan,
} from "@/lib/focus-lock/controller";
import { focusLockCapability } from "@/lib/focus-lock/native";
import type { FocusWindow } from "@/lib/focus-lock/plan";
import { ensureHomeMasjidLoaded } from "@/lib/masjid/home-masjid";
import { trackerStore } from "@/stores/tracker-store";
import { deferred } from "@/test-support/async";
import { makeFocusPrefs } from "@/test-support/focus-lock";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore } from "@/test-support/store";

import { FocusLockHost } from "./focus-lock-host";

const WINDOW: FocusWindow = {
  id: "2026-11-30:dhuhr",
  date: "2026-11-30",
  prayers: ["dhuhr"],
  start: new Date("2026-11-30T12:30:00.000Z"),
  end: new Date("2026-11-30T13:20:00.000Z"),
  anchor: "adhan",
};

const mockPlan: {
  windows: FocusWindow[];
  prefs: ReturnType<typeof makeFocusPrefs>;
  active: FocusWindow | null;
  next: FocusWindow | null;
  now: Date;
} = {
  windows: [],
  prefs: makeFocusPrefs(),
  active: null,
  next: null,
  now: new Date("2026-11-30T12:40:00.000Z"),
};

jest.mock("@/hooks/use-focus-lock", () => ({ useFocusPlan: () => mockPlan }));
jest.mock("@/hooks/use-foreground-interval", () => ({ useForegroundInterval: jest.fn() }));
jest.mock("@/lib/focus-lock/controller", () => ({
  drainNativeStatus: jest.fn(async () => undefined),
  emergencyLeftNow: jest.fn(() => 2),
  endWindowIfPrayed: jest.fn(async () => undefined),
  syncNativePlan: jest.fn(async () => ({ windows: [] })),
}));
jest.mock("@/lib/focus-lock/native", () => ({ focusLockCapability: jest.fn(() => "soft") }));
jest.mock("@/lib/masjid/home-masjid", () => ({ ensureHomeMasjidLoaded: jest.fn(async () => {}) }));
jest.mock("@/stores/focus-lock-store", () => ({
  focusLockStore: {
    getState: () => mockFocusStore,
  },
}));
const mockFocusStore = {
  recordEmergency: jest.fn(async () => undefined),
  markEnded: jest.fn(async () => undefined),
};
jest.mock("./use-native-focus-theme", () => ({
  useNativeFocusTheme: () => mockTheme,
}));
let mockTheme: Record<string, string> = { accent: "#00aa00" };

/** Stand-in prompt: exposes its props and one button per unlock path. */
jest.mock("./focus-soft-prompt", () => {
  const { Pressable, Text, View } = require("react-native") as typeof import("react-native");
  return {
    FocusSoftPrompt: (props: {
      window: { id: string };
      mode: string;
      emergencyLeft: number;
      onDismiss: () => void;
      onUnlock: (action: string) => Promise<void>;
    }) => (
      <View testID="soft-prompt">
        <Text>{`prompt ${props.window.id} ${props.mode} left=${props.emergencyLeft}`}</Text>
        <Pressable accessibilityRole="button" onPress={props.onDismiss}>
          <Text>Not now</Text>
        </Pressable>
        {(["markedPrayed", "holdPrayNow", "emergency"] as const).map((action) => (
          <Pressable
            key={action}
            accessibilityRole="button"
            onPress={() => void props.onUnlock(action)}
          >
            <Text>{action}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

const capability = jest.mocked(focusLockCapability);
const sync = jest.mocked(syncNativePlan);

function setPlan(overrides: Partial<typeof mockPlan>) {
  Object.assign(mockPlan, overrides);
}

async function renderHost() {
  const utils = await renderWithTheme(<FocusLockHost />);
  // Let the async sync effect settle.
  await act(async () => {});
  return utils;
}

beforeEach(() => {
  jest.clearAllMocks();
  capability.mockReturnValue("soft");
  sync.mockResolvedValue({ windows: [] } as never);
  mockTheme = { accent: "#00aa00" };
  setPlan({
    windows: [WINDOW],
    prefs: makeFocusPrefs({ unlockMode: "gentle" }),
    active: WINDOW,
    next: null,
  });
});

afterEach(restoreTrackerStore);

describe("FocusLockHost", () => {
  const onPlatform = usePlatformSwitch();

  it("renders nothing on TV", async () => {
    onPlatform({ isTV: true });
    await renderHost();
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
    expect(sync).not.toHaveBeenCalled();
  });

  it("soft mode: syncs the plan, loads the home masjid and shows the prompt in a window", async () => {
    await renderHost();
    expect(ensureHomeMasjidLoaded).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(mockTheme);
    expect(drainNativeStatus).not.toHaveBeenCalled();
    expect(screen.getByText(`prompt ${WINDOW.id} gentle left=2`)).toBeTruthy();
    expect(emergencyLeftNow).toHaveBeenCalledWith(mockPlan.prefs, mockPlan.now);
  });

  it("swallows a failed home-masjid load", async () => {
    jest.mocked(ensureHomeMasjidLoaded).mockRejectedValueOnce(new Error("offline"));
    await renderHost();
    expect(screen.getByTestId("soft-prompt")).toBeTruthy();
  });

  it("hard mode: drains native unlocks first and never shows the soft prompt", async () => {
    capability.mockReturnValue("hard");
    await renderHost();
    expect(drainNativeStatus).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
  });

  it("shows nothing when focus lock is off", async () => {
    setPlan({ prefs: makeFocusPrefs({ enabled: false }) });
    await renderHost();
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
  });

  it("shows nothing outside a window", async () => {
    setPlan({ active: null });
    await renderHost();
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
  });

  it("'Not now' hides the prompt for this window only", async () => {
    await renderHost();
    await fireEvent.press(screen.getByText("Not now"));
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
  });

  it("marking the salah prayed unlocks without ending the window by hand", async () => {
    await renderHost();
    await fireEvent.press(screen.getByText("markedPrayed"));
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
    expect(mockFocusStore.markEnded).not.toHaveBeenCalled();
    expect(mockFocusStore.recordEmergency).not.toHaveBeenCalled();
  });

  it("the gentle hold unlocks and ends the window", async () => {
    await renderHost();
    await fireEvent.press(screen.getByText("holdPrayNow"));
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
    expect(mockFocusStore.markEnded).toHaveBeenCalledWith(WINDOW.id);
    expect(mockFocusStore.recordEmergency).not.toHaveBeenCalled();
  });

  it("an emergency unlock is recorded and ends the window", async () => {
    jest.useFakeTimers({ now: new Date("2026-11-30T12:45:00.000Z"), doNotFake: ["nextTick"] });
    try {
      await renderHost();
      await fireEvent.press(screen.getByText("emergency"));
      expect(mockFocusStore.recordEmergency).toHaveBeenCalledWith(["2026-11-30T12:45:00.000Z"]);
      expect(mockFocusStore.markEnded).toHaveBeenCalledWith(WINDOW.id);
    } finally {
      jest.useRealTimers();
    }
  });

  it("an unlock that lands after the window closed does nothing more", async () => {
    const { rerender } = await renderHost();
    // Capture the handler, then let the plan move past the window before it runs.
    const button = screen.getByText("holdPrayNow");
    setPlan({ active: null });
    await fireEvent.press(button);
    await rerender(<FocusLockHost />);
    expect(mockFocusStore.markEnded).not.toHaveBeenCalled();
  });

  it("'Not now' after the window closed just hides the prompt", async () => {
    const { rerender } = await renderHost();
    const notNow = screen.getByText("Not now");
    setPlan({ active: null });
    await fireEvent.press(notNow);
    await rerender(<FocusLockHost />);
    expect(screen.queryByTestId("soft-prompt")).toBeNull();
    // A later window still prompts (nothing was remembered as dismissed).
    setPlan({ active: WINDOW });
    await rerender(<FocusLockHost />);
    await act(async () => {});
    expect(screen.getByTestId("soft-prompt")).toBeTruthy();
  });

  it("ends the current window when the tracker store changes (salah marked elsewhere)", async () => {
    sync.mockResolvedValue({ windows: [WINDOW] } as never);
    await renderHost();
    await act(async () => {
      trackerStore.setState({ prayerStatus: { ...trackerStore.getState().prayerStatus } });
    });
    expect(endWindowIfPrayed).toHaveBeenCalledWith([WINDOW]);
  });

  it("re-syncs on the foreground / 15-minute tick", async () => {
    await renderHost();
    const [tick, interval, options] = jest.mocked(useForegroundInterval).mock.calls[0] ?? [];
    expect(interval).toBe(15 * 60_000);
    expect(options).toEqual({ immediate: false });
    expect(sync).toHaveBeenCalledTimes(1);
    await act(async () => {
      tick?.();
    });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it("drops a sync result that resolves after the plan changed", async () => {
    const stale = deferred<{ windows: FocusWindow[] }>();
    sync.mockReturnValueOnce(stale.promise as never).mockResolvedValue({ windows: [] } as never);
    const { rerender } = await renderHost();
    mockTheme = { accent: "#0000ff" };
    await rerender(<FocusLockHost />);
    await act(async () => {
      stale.resolve({ windows: [WINDOW] });
    });
    await act(async () => {
      trackerStore.setState({ prayerStatus: { ...trackerStore.getState().prayerStatus } });
    });
    // The stale snapshot (with WINDOW) never became the current one.
    expect(endWindowIfPrayed).toHaveBeenLastCalledWith([]);
  });
});
