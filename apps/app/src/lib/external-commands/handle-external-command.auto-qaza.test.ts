import { act } from "@testing-library/react-native";

import { PrayerRepository, QazaRepository } from "@/db";
import { resetAutoQazaWatermark, runAutoQazaPass } from "@/lib/auto-qaza/run";
import { computeLocationPrayerTimes } from "@/lib/location";
import { markCommandFromReminderData } from "@/lib/notifications/reminder-actions";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { resetTrackerStore } from "@/test-support/store";

import { handleExternalCommand } from "./handle-external-command";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

/**
 * MOB-Q-1 end to end: the real tracker, location and preferences stores plus
 * the real auto-qaza pass. A place whose solar time matches the device clock
 * (longitude from the UTC offset) keeps Isha before midnight and Fajr after it
 * in any test time zone.
 */
const DAY = new Date(2026, 2, 10);
const NEXT_DAY = new Date(2026, 2, 11);
const LOCATION = buildStoredLocation({
  latitude: 21.42,
  longitude: -DAY.getTimezoneOffset() / 4,
  timeZone: undefined,
});
const TIMES = computeLocationPrayerTimes(LOCATION, DAY);
const NEXT_TIMES = computeLocationPrayerTimes(LOCATION, NEXT_DAY);
const DATE = "2026-03-10";
const initialLocation = locationStore.getState();

/** 00:20 on the next calendar day — Isha's time runs until Fajr. */
const AFTER_MIDNIGHT = new Date(2026, 2, 11, 0, 20);
const AFTER_FAJR = new Date(NEXT_TIMES.fajr.getTime() + 60_000);
const MORNING = new Date(NEXT_TIMES.fajr.getTime() + 2 * 60 * 60_000);

/** The Isha prayer-time reminder's Mark action for DATE. */
const ishaReminderMark = () => markCommandFromReminderData({ prayerId: "isha", prayerDate: DATE });

async function setup() {
  await resetTrackerStore();
  await setPreferences({ autoQazaMissed: true, autoQazaWitr: false });
  preferencesStore.setState({ isReady: true });
  locationStore.setState({ location: LOCATION, isReady: true });
  // Auto-qaza judges what ends after Isha began (i.e. Isha itself at the next Fajr).
  await resetAutoQazaWatermark(TIMES.isha);
}

async function mark(command = ishaReminderMark(), now = AFTER_MIDNIGHT) {
  let result: Awaited<ReturnType<typeof handleExternalCommand>> | undefined;
  await act(async () => {
    result = await handleExternalCommand(command, { now });
  });
  return result;
}

async function autoQazaPass(now: Date) {
  let marked: Awaited<ReturnType<typeof runAutoQazaPass>> = [];
  await act(async () => {
    marked = await runAutoQazaPass({ now: () => now });
  });
  return marked;
}

async function isha(date = DATE) {
  const [log, counter] = await Promise.all([
    PrayerRepository.getLog("isha", date),
    QazaRepository.getCounter("isha"),
  ]);
  return { status: log?.status, qazaRemaining: counter.remaining };
}

afterEach(async () => {
  locationStore.setState(initialLocation, true);
  await resetPreferences();
});

describe("Isha reminder marked after midnight with auto-qaza on (MOB-Q-1)", () => {
  it("sanity: the test place has Isha before midnight and Fajr after it", () => {
    expect(TIMES.isha.getTime()).toBeLessThan(new Date(2026, 2, 11).getTime());
    expect(AFTER_MIDNIGHT.getTime()).toBeLessThan(NEXT_TIMES.fajr.getTime());
  });

  it("marks last night's Isha, so the Fajr auto-qaza pass leaves it alone", async () => {
    await setup();

    expect(await mark()).toEqual({
      ok: true,
      prayerId: "isha",
      date: DATE,
      previous: "pending",
    });
    expect(await autoQazaPass(AFTER_FAJR)).toEqual([]);

    expect(await isha()).toEqual({ status: "completed", qazaRemaining: 0 });
    // Tonight's Isha is untouched.
    expect(await PrayerRepository.getLog("isha", "2026-03-11")).toBeUndefined();
  });

  it("an iOS tap drained after the pass already added it to Qaza clears that debt", async () => {
    await setup();
    expect((await autoQazaPass(AFTER_FAJR)).map((w) => w.prayerId)).toEqual(["isha"]);
    expect(await isha()).toEqual({ status: "missed", qazaRemaining: 1 });

    expect(await mark(ishaReminderMark(), MORNING)).toMatchObject({ ok: true, date: DATE });

    expect(await isha()).toEqual({ status: "completed", qazaRemaining: 0 });
  });

  it("'Mark current' after midnight also lands on last night's Isha", async () => {
    await setup();
    expect(await mark({ type: "mark-current-obligatory", source: "widget" })).toMatchObject({
      ok: true,
      prayerId: "isha",
      date: DATE,
    });
    expect(await autoQazaPass(AFTER_FAJR)).toEqual([]);
    expect(await isha()).toEqual({ status: "completed", qazaRemaining: 0 });
  });

  it("a stamped tap drained three days later still clears the auto-qaza Missed", async () => {
    await setup();
    await autoQazaPass(AFTER_FAJR);
    expect(await isha()).toEqual({ status: "missed", qazaRemaining: 1 });
    const threeDaysLater = new Date(MORNING.getTime() + 3 * 24 * 60 * 60_000);
    // Native queue stamp: the user tapped Mark at 00:20, while Isha was still running.
    const tapped = { ...ishaReminderMark(), enqueuedAt: AFTER_MIDNIGHT.getTime() };

    expect(await mark(tapped, threeDaysLater)).toMatchObject({ ok: true, date: DATE });
    expect(await isha()).toEqual({ status: "completed", qazaRemaining: 0 });
  });

  it("still rejects an unstamped mark from two days back, so auto-qaza's verdict stands", async () => {
    await setup();
    await autoQazaPass(AFTER_FAJR);
    const twoDaysLater = new Date(MORNING.getTime() + 24 * 60 * 60_000);

    expect(await mark(ishaReminderMark(), twoDaysLater)).toEqual({
      ok: false,
      reason: "invalid_date",
    });
    expect(await isha()).toEqual({ status: "missed", qazaRemaining: 1 });
  });
});
