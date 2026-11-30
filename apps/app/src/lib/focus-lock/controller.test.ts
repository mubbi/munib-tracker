import type { FocusLockPrefs, UserPreferences } from "@munib-tracker/shared/types";
import { getLocalDateString } from "@munib-tracker/shared/utils";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { iqamahFor } from "@/lib/masjid/home-masjid";
import { focusLockStore } from "@/stores/focus-lock-store";
import { locationStore } from "@/stores/location-store";
import { trackerStore } from "@/stores/tracker-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { buildUserPreferences } from "@/test-support/fixtures/preferences";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import {
  completedFromStatus,
  computeFocusPlan,
  currentFocusPlan,
  drainNativeStatus,
  emergencyLeftNow,
  endWindowIfPrayed,
  syncNativePlan,
} from "./controller";
import * as native from "./native";
import { asTranslate, toNativeWindows } from "./payload";
import type { FocusWindow } from "./plan";
import { DEFAULT_FOCUS_LOCK_PREFS } from "./prefs";

jest.mock("./native", () => ({
  ...jest.requireActual("./native"),
  endWindowNow: jest.fn(async () => undefined),
  focusLockCapability: jest.fn(() => "soft"),
  setPlan: jest.fn(async () => undefined),
  status: jest.fn(async () => ({ active: false, emergencyLeft: 0 })),
}));

jest.mock("@/lib/masjid/home-masjid", () => ({
  ...jest.requireActual("@/lib/masjid/home-masjid"),
  iqamahFor: jest.fn(() => null),
}));

/** Today's key — ended ids older than yesterday are pruned by the store. */
const TODAY = getLocalDateString();

/** A window running right now (one hour either side). */
function activeWindow(id: string, prayers: FocusWindow["prayers"]): FocusWindow {
  const now = Date.now();
  return {
    id,
    date: id.slice(0, 10),
    prayers,
    start: new Date(now - 3_600_000),
    end: new Date(now + 3_600_000),
    anchor: "adhan",
  };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.mocked(native.endWindowNow).mockClear();
  await focusLockStore.getState().clear();
});

describe("endWindowIfPrayed", () => {
  it("ends a merged window when one prayer is marked, but records it ended only once all are prayed", async () => {
    const merged = activeWindow(`${TODAY}:maghrib+isha`, ["maghrib", "isha"]);
    trackerStore.setState({ prayerStatus: { maghrib: "completed" } as never });

    expect(await endWindowIfPrayed([merged])).toBe(merged.id);
    expect(native.endWindowNow).toHaveBeenCalledWith(merged.id);
    // Not recorded: the re-plan must still lock for Isha (an ended merged id covers its parts).
    expect(focusLockStore.getState().endedIds).toEqual([]);

    trackerStore.setState({
      prayerStatus: { maghrib: "completed", isha: "completed" } as never,
    });
    expect(await endWindowIfPrayed([merged])).toBe(merged.id);
    expect(focusLockStore.getState().endedIds).toEqual([merged.id]);
  });

  it("does nothing while no prayer in the active window is marked", async () => {
    trackerStore.setState({ prayerStatus: {} as never });
    expect(await endWindowIfPrayed([activeWindow(`${TODAY}:asr`, ["asr"])])).toBeNull();
    expect(native.endWindowNow).not.toHaveBeenCalled();
  });
});

const ENABLED: FocusLockPrefs = { ...DEFAULT_FOCUS_LOCK_PREFS, enabled: true };
const LONDON = buildStoredLocation({ timeZone: "Europe/London" });
/** Mid-morning, so later windows today and tomorrow's are still ahead. */
const NOW = new Date("2026-11-30T09:00:00.000Z");

function planInput(overrides: Partial<UserPreferences> = {}) {
  return {
    prefs: buildUserPreferences({ focusLock: ENABLED, ...overrides }),
    location: LONDON,
    trackerDate: "2026-11-30",
    prayerStatus: {},
    endedIds: [],
  };
}

const THEME: native.NativeFocusTheme = {
  accent: "#000",
  accentForeground: "#fff",
  background: "#fff",
  foreground: "#000",
  muted: "#888",
};

describe("completedFromStatus", () => {
  it("keeps only completed fard for the date", () => {
    expect(
      completedFromStatus("2026-11-30", {
        fajr: "completed",
        dhuhr: "delayed",
        witr: "completed",
        isha: "completed",
      }),
    ).toEqual({ "2026-11-30": { fajr: true, isha: true } });
  });
});

describe("computeFocusPlan", () => {
  it("plans windows from the prefs and location, without iqamah by default", () => {
    const plan = computeFocusPlan(planInput(), NOW);
    expect(plan.prefs.enabled).toBe(true);
    expect(plan.days).toHaveLength(2);
    expect(plan.windows.length).toBeGreaterThan(0);
    expect(plan.iqamahAvailable).toBe(false);
  });

  it("pauses while excused", () => {
    expect(computeFocusPlan(planInput({ activeExcusedReason: "travel" }), NOW).windows).toEqual([]);
  });

  it("offers the iqamah anchor when the lookup has times", () => {
    const plan = computeFocusPlan(
      { ...planInput(), iqamah: (_date, prayer) => (prayer === "dhuhr" ? "12:30" : null) },
      NOW,
    );
    expect(plan.iqamahAvailable).toBe(true);
  });

  it("plans from the current time by default", () => {
    expect(computeFocusPlan(planInput()).days).toHaveLength(2);
  });
});

describe("live-store plans", () => {
  beforeEach(async () => {
    await setPreferences({ focusLock: ENABLED });
    locationStore.setState({ location: LONDON });
    trackerStore.setState({ date: getLocalDateString(), prayerStatus: {} } as never);
    jest.mocked(iqamahFor).mockReset();
    jest.mocked(native.setPlan).mockClear();
    jest.mocked(native.focusLockCapability).mockReturnValue("soft");
  });

  afterEach(resetPreferences);

  it("currentFocusPlan reads the home masjid iqamah and survives a failing lookup", () => {
    jest.mocked(iqamahFor).mockImplementation((_date, prayer) => {
      if (prayer === "fajr") throw new Error("no masjid data");
      return prayer === "dhuhr" ? "12:30" : null;
    });
    const plan = currentFocusPlan(NOW);
    expect(plan.iqamahAvailable).toBe(true);
    expect(plan.windows.length).toBeGreaterThan(0);
    expect(iqamahFor).toHaveBeenCalled();
    expect(currentFocusPlan().prefs.enabled).toBe(true);
  });

  it("syncNativePlan does not touch the native scheduler on a soft-only device", async () => {
    const snapshot = await syncNativePlan(THEME);
    expect(snapshot.prefs.enabled).toBe(true);
    expect(native.setPlan).not.toHaveBeenCalled();
  });

  it("syncNativePlan sends only the extra windows until setup is done", async () => {
    jest.mocked(native.focusLockCapability).mockReturnValue("hard");
    const extra: FocusWindow = {
      id: "test",
      date: "2026-11-30",
      prayers: ["dhuhr"],
      start: new Date("2026-11-30T12:00:00.000Z"),
      end: new Date("2026-11-30T12:05:00.000Z"),
      anchor: "adhan",
    };
    await syncNativePlan(THEME, [extra]);
    const [windows, cfg] = jest.mocked(native.setPlan).mock.calls[0] ?? [];
    expect(windows?.map((w) => w.id)).toEqual(["test"]);
    expect(cfg).toMatchObject({ confirmNotification: true, theme: THEME });
  });

  it("syncNativePlan arms the planned windows once set up, honouring the confirm toggle", async () => {
    jest.mocked(native.focusLockCapability).mockReturnValue("hard");
    await focusLockStore.getState().patch({ setupDone: true });
    await setPreferences({
      focusLock: ENABLED,
      notificationPrefs: { ...buildUserPreferences().notificationPrefs, focusLock: false },
    });
    const snapshot = await syncNativePlan(THEME);
    const [windows, cfg] = jest.mocked(native.setPlan).mock.calls[0] ?? [];
    const t = asTranslate(((key: string) => key) as never);
    expect(windows?.map((w) => w.id)).toEqual(
      toNativeWindows(snapshot.windows, t).map((w) => w.id),
    );
    expect(windows?.length).toBeGreaterThan(0);
    expect(cfg?.confirmNotification).toBe(false);
  });
});

describe("native status and emergency allowance", () => {
  it("endWindowIfPrayed does nothing without an active window", async () => {
    expect(await endWindowIfPrayed([])).toBeNull();
    expect(native.endWindowNow).not.toHaveBeenCalled();
  });

  it("drainNativeStatus merges native unlocks and ended windows", async () => {
    const unlock = new Date().toISOString();
    jest.mocked(native.status).mockResolvedValueOnce({
      active: false,
      emergencyLeft: 1,
      emergencyUnlocks: [unlock],
      endedIds: [`${TODAY}:asr`],
    });
    const status = await drainNativeStatus();
    expect(status.emergencyLeft).toBe(1);
    expect(focusLockStore.getState().emergencyLog).toEqual([unlock]);
    expect(focusLockStore.getState().endedIds).toEqual([`${TODAY}:asr`]);
  });

  it("drainNativeStatus leaves the store alone when native reports nothing", async () => {
    jest.mocked(native.status).mockResolvedValueOnce({ active: true, emergencyLeft: 2 });
    await drainNativeStatus();
    expect(focusLockStore.getState().emergencyLog).toEqual([]);
    expect(focusLockStore.getState().endedIds).toEqual([]);
  });

  it("emergencyLeftNow subtracts today's unlocks from the daily allowance", async () => {
    await focusLockStore.getState().recordEmergency([new Date().toISOString()]);
    const prefs = { ...ENABLED, emergencyUnlocksPerDay: 3 };
    expect(emergencyLeftNow(prefs)).toBe(2);
    expect(emergencyLeftNow(prefs, new Date(Date.now() + 2 * 86_400_000))).toBe(3);
  });
});
