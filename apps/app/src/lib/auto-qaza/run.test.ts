import { act } from "@testing-library/react-native";

import { PrayerRepository, QazaRepository } from "@/db";
import { DB_KEYS } from "@/db/keys";
import { readJSON } from "@/db/store";
import {
  AUTO_QAZA_WITR_ASK_ID,
  resetAutoQazaWatermark,
  runAutoQazaPass,
} from "@/lib/auto-qaza/run";
import { computeLocationPrayerTimes } from "@/lib/location";
import { locationStore } from "@/stores/location-store";
import { preferencesStore } from "@/stores/preferences-store";
import { trackerStore } from "@/stores/tracker-store";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { resetTrackerStore } from "@/test-support/store";

jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const LOCATION = buildStoredLocation();
const TIMES = computeLocationPrayerTimes(LOCATION, new Date(2026, 2, 10));
const DATE = "2026-03-10";
const initialLocation = locationStore.getState();

/** Just after Asr ends (Maghrib begins). */
const AFTER_ASR = new Date(TIMES.maghrib.getTime() + 60_000);
/** Watermark at Dhuhr's end (Asr begins) — only Asr ends between it and AFTER_ASR. */
const AT_ASR = TIMES.asr;

async function setup(prefs: Parameters<typeof setPreferences>[0] = { autoQazaMissed: true }) {
  await resetTrackerStore();
  await setPreferences(prefs);
  preferencesStore.setState({ isReady: true });
  locationStore.setState({ location: LOCATION, isReady: true });
}

async function pass(now: Date, deliver = jest.fn().mockResolvedValue(undefined)) {
  let marked: Awaited<ReturnType<typeof runAutoQazaPass>> = [];
  await act(async () => {
    marked = await runAutoQazaPass({ deliver, now: () => now });
  });
  return { marked, deliver };
}

async function asrQaza() {
  const [log, counter] = await Promise.all([
    PrayerRepository.getLog("asr", DATE),
    QazaRepository.getCounter("asr"),
  ]);
  return {
    status: log?.status,
    qazaDebtAdded: log?.qazaDebtAdded,
    autoQaza: log?.autoQaza,
    remaining: counter.remaining,
  };
}

afterEach(async () => {
  locationStore.setState(initialLocation, true);
  await resetPreferences();
});

describe("runAutoQazaPass", () => {
  it("marks an unmarked fard missed + auto, adds it to the counter and notifies once", async () => {
    await setup();
    await resetAutoQazaWatermark(AT_ASR);

    const { marked, deliver } = await pass(AFTER_ASR);

    expect(marked.map((w) => w.prayerId)).toEqual(["asr"]);
    expect(await asrQaza()).toEqual({
      status: "missed",
      qazaDebtAdded: true,
      autoQaza: true,
      remaining: 1,
    });
    expect(trackerStore.getState().prayerAutoQaza).toEqual({});
    expect(trackerStore.getState().qazaCounters.find((c) => c.prayerId === "asr")?.remaining).toBe(
      1,
    );
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({
      kind: "reminder",
      id: `os-autoQaza:asr:${DATE}`,
      title: "Asr added to Qaza",
      route: "/tracker",
    });
    expect(deliver.mock.calls[0]?.[0].body).toContain("Maghrib");
  });

  it('never writes the "qaza" status, so the day doesn\'t count toward the streak', async () => {
    await setup();
    await resetAutoQazaWatermark(AT_ASR);
    await pass(AFTER_ASR);
    expect(trackerStore.getState().achievementStats.streak).toBe(0);
  });

  it("a later manual mark clears the auto flag and the qaza it added", async () => {
    await setup();
    await resetAutoQazaWatermark(AT_ASR);
    await pass(AFTER_ASR);

    await act(() => trackerStore.getState().setPrayerStatusOnDate(DATE, "asr", "completed"));

    expect(await asrQaza()).toEqual({
      status: "completed",
      qazaDebtAdded: false,
      autoQaza: undefined,
      remaining: 0,
    });
  });

  it("judges each window once — a Salah set back to unmarked is not re-marked", async () => {
    await setup();
    await resetAutoQazaWatermark(AT_ASR);
    await pass(AFTER_ASR);
    await act(() => trackerStore.getState().setPrayerStatusOnDate(DATE, "asr", "pending"));

    const { marked } = await pass(new Date(AFTER_ASR.getTime() + 60_000));

    expect(marked).toEqual([]);
    expect(await asrQaza()).toMatchObject({ status: "pending", autoQaza: undefined, remaining: 0 });
  });

  it.each([
    ["completed", "completed" as const],
    ["missed", "missed" as const],
  ])("leaves a %s Salah alone", async (_label, status) => {
    await setup();
    await resetAutoQazaWatermark(AT_ASR);
    await act(() => trackerStore.getState().setPrayerStatusOnDate(DATE, "asr", status));

    const { marked, deliver } = await pass(AFTER_ASR);

    expect(marked).toEqual([]);
    expect(deliver).not.toHaveBeenCalled();
    expect((await PrayerRepository.getLog("asr", DATE))?.status).toBe(status);
  });

  it("never back-fills: the first pass after turning on only starts the watermark", async () => {
    await setup();

    const { marked } = await pass(AFTER_ASR);

    expect(marked).toEqual([]);
    expect(await readJSON(DB_KEYS.autoQazaCheckedAt, null)).toBe(AFTER_ASR.toISOString());
  });

  it("does nothing and clears the watermark while the setting is off", async () => {
    await setup({ autoQazaMissed: false });
    await resetAutoQazaWatermark(AT_ASR);

    const { marked } = await pass(AFTER_ASR);

    expect(marked).toEqual([]);
    expect(await readJSON(DB_KEYS.autoQazaCheckedAt, null)).toBeNull();
    expect((await asrQaza()).remaining).toBe(0);
  });

  it("skips Salah during an excused period and moves the watermark on", async () => {
    await setup({ autoQazaMissed: true, activeExcusedReason: "sick" });
    await resetAutoQazaWatermark(AT_ASR);

    const { marked } = await pass(AFTER_ASR);

    expect(marked).toEqual([]);
    expect(await readJSON(DB_KEYS.autoQazaCheckedAt, null)).toBe(AFTER_ASR.toISOString());
  });

  describe("Witr", () => {
    const NEXT_FAJR = computeLocationPrayerTimes(LOCATION, new Date(2026, 2, 11)).fajr;
    const AFTER_FAJR = new Date(NEXT_FAJR.getTime() + 60_000);
    const witrLog = () => PrayerRepository.getLog("witr", DATE);

    async function nightPass(prefs: Parameters<typeof setPreferences>[0]) {
      await setup({ autoQazaMissed: true, ...prefs });
      await act(() => trackerStore.getState().setPrayerStatusOnDate(DATE, "isha", "completed"));
      await resetAutoQazaWatermark(TIMES.isha);
      return pass(AFTER_FAJR);
    }

    it("follows a Hanafi madhhab: Witr is marked missed + auto and counted", async () => {
      const { marked, deliver } = await nightPass({ madhhab: "hanafi" });
      expect(marked.map((w) => w.prayerId)).toEqual(["witr"]);
      expect(await witrLog()).toMatchObject({ status: "missed", autoQaza: true });
      expect((await QazaRepository.getCounter("witr")).remaining).toBe(1);
      expect(deliver.mock.calls[0]?.[0]).toMatchObject({ title: "Witr added to Qaza" });
    });

    it("sends one notice for Isha + Witr when both ended unmarked", async () => {
      await setup({ autoQazaMissed: true, madhhab: "hanafi" });
      await resetAutoQazaWatermark(TIMES.isha);
      const { marked, deliver } = await pass(AFTER_FAJR);
      expect(marked.map((w) => w.prayerId)).toEqual(["isha", "witr"]);
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(deliver.mock.calls[0]?.[0]).toMatchObject({
        id: `os-autoQaza:isha:${DATE}`,
        title: "Isha and Witr added to Qaza",
      });
    });

    it("leaves Witr alone for Shafi'i or an explicit off", async () => {
      for (const prefs of [{ madhhab: "shafii" as const }, { autoQazaWitr: false }]) {
        const { marked, deliver } = await nightPass(prefs);
        expect(marked).toEqual([]);
        expect(deliver).not.toHaveBeenCalled();
        expect(await witrLog()).toBeUndefined();
      }
    });

    it("asks once (no madhhab, no choice) instead of marking Witr", async () => {
      const { marked, deliver } = await nightPass({});
      expect(marked).toEqual([]);
      expect(await witrLog()).toBeUndefined();
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(deliver.mock.calls[0]?.[0]).toMatchObject({
        id: AUTO_QAZA_WITR_ASK_ID,
        title: "Should auto-Qaza include Witr?",
        route: "/settings/fiqh?focus=fiqh.qaza.autoAddWitr",
      });
    });
  });
});
