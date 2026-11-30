import { rescheduleReminders } from "@/lib/notifications/reschedule";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences, setPreferences } from "@/test-support/preferences";

import { setHijriObserver } from "./hijri";
import {
  clearHijriMonthStarts,
  currentHijriBasis,
  currentHijriBasisPlace,
  keepHijriCorrectionsForCurrentPlace,
  saveHijriAdjustment,
  setHijriMonthStart,
  setHijriOffsetDays,
} from "./hijri-adjustment-actions";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const NOW = new Date("2026-11-30T09:00:00.000Z");
const mockReschedule = rescheduleReminders as jest.MockedFunction<typeof rescheduleReminders>;
const initialLocation = locationStore.getState().location;

function stored() {
  return preferencesStore.getState().prefs.hijriAdjustment;
}

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW, advanceTimers: true });
  mockReschedule.mockReset();
  mockReschedule.mockResolvedValue(undefined);
  locationStore.setState({
    location: buildStoredLocation({ city: "Lahore", label: "Lahore, PK" }),
  });
  // The location store re-registers the sighting observer; pin Umm al-Qura dates.
  setHijriObserver(null);
  await resetPreferences();
});

afterEach(async () => {
  jest.useRealTimers();
  locationStore.setState({ location: initialLocation });
  await resetPreferences();
});

describe("current basis", () => {
  it("is Umm al-Qura without a sighting observer and sighting with one", () => {
    expect(currentHijriBasis()).toBe("umalqura");
    setHijriObserver({ latitude: 31.52, longitude: 74.36 });
    expect(currentHijriBasis()).toBe("sighting:32,74");
  });

  it("names the place by city, then label, else nothing", () => {
    expect(currentHijriBasisPlace()).toBe("Lahore");
    locationStore.setState({ location: buildStoredLocation({ city: undefined, label: "Pin" }) });
    expect(currentHijriBasisPlace()).toBe("Pin");
    locationStore.setState({
      location: buildStoredLocation({ city: undefined, label: undefined as unknown as string }),
    });
    expect(currentHijriBasisPlace()).toBeUndefined();
  });
});

describe("saveHijriAdjustment", () => {
  it("stores an explicit neutral value when cleared, then reschedules reminders", async () => {
    await saveHijriAdjustment(undefined);
    expect(stored()).toEqual({ offsetDays: 0, updatedAt: NOW.toISOString() });
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });

  it("keeps the saved value when rescheduling fails", async () => {
    mockReschedule.mockRejectedValueOnce(new Error("scheduler down"));
    const value = { offsetDays: 1 as const, updatedAt: NOW.toISOString() };
    await expect(saveHijriAdjustment(value)).resolves.toBeUndefined();
    expect(stored()).toEqual(value);
  });
});

describe("edits", () => {
  it("sets the offset stamped with the current basis and place", async () => {
    await setHijriOffsetDays(-1);
    expect(stored()).toEqual({
      offsetDays: -1,
      basis: "umalqura",
      basisPlace: "Lahore",
      updatedAt: NOW.toISOString(),
    });
  });

  it("records and clears a month start correction", async () => {
    // Umm al-Qura starts Ramadan 1445 on 11 March 2024; Sha'ban 1445 has 29 days there.
    await setHijriMonthStart(1445, 9, "2024-03-12");
    expect(stored()?.monthStarts).toEqual({ "1445-09": "2024-03-12" });

    await setHijriMonthStart(1445, 9, null);
    expect(stored()).toEqual({ offsetDays: 0, updatedAt: NOW.toISOString() });
  });

  it("clears every correction but keeps the offset", async () => {
    await setPreferences({
      hijriAdjustment: {
        offsetDays: 1,
        monthStarts: { "1445-09": "2024-03-13" },
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    await clearHijriMonthStarts();
    expect(stored()).toEqual({
      offsetDays: 1,
      basis: "umalqura",
      basisPlace: "Lahore",
      updatedAt: NOW.toISOString(),
    });
  });

  it("re-stamps corrections with the current place", async () => {
    await setPreferences({
      hijriAdjustment: {
        offsetDays: 0,
        monthStarts: { "1445-09": "2024-03-12" },
        basis: "sighting:25,67",
        basisPlace: "Karachi",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    await keepHijriCorrectionsForCurrentPlace();
    expect(stored()).toEqual({
      offsetDays: 0,
      monthStarts: { "1445-09": "2024-03-12" },
      basis: "umalqura",
      basisPlace: "Lahore",
      updatedAt: NOW.toISOString(),
    });
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });
});
