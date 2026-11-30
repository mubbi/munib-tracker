import {
  autoQazaActive,
  autoQazaWindows,
  autoQazaWitrChoice,
  groupAutoQazaWindows,
  isAutoQazaDue,
  nextDateKey,
  shouldAutoQaza,
} from "@/lib/auto-qaza/rules";
import { computeLocationPrayerTimes } from "@/lib/location";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { buildUserPreferences } from "@/test-support/fixtures/preferences";

const LOCATION = buildStoredLocation();
const DAY = new Date(2026, 2, 10);
const NEXT_DAY = new Date(2026, 2, 11);
const TODAY = computeLocationPrayerTimes(LOCATION, DAY);
const TOMORROW = computeLocationPrayerTimes(LOCATION, NEXT_DAY);

describe("autoQazaWindows", () => {
  it("ends each fard when the next one begins — Fajr at sunrise, Isha at the next Fajr", () => {
    const windows = autoQazaWindows(LOCATION, TODAY.fajr, TOMORROW.fajr);
    expect(windows.map((w) => [w.prayerId, w.date, w.endsAt.getTime()])).toEqual([
      ["fajr", "2026-03-10", TODAY.sunrise.getTime()],
      ["dhuhr", "2026-03-10", TODAY.asr.getTime()],
      ["asr", "2026-03-10", TODAY.maghrib.getTime()],
      ["maghrib", "2026-03-10", TODAY.isha.getTime()],
      ["isha", "2026-03-10", TOMORROW.fajr.getTime()],
    ]);
  });

  it("keeps only ends inside (from, to]", () => {
    const windows = autoQazaWindows(LOCATION, TODAY.sunrise, TODAY.maghrib);
    expect(windows.map((w) => w.prayerId)).toEqual(["dhuhr", "asr"]);
  });

  it("includes last night's Isha when the range starts before today's Fajr", () => {
    const beforeFajr = new Date(TODAY.fajr.getTime() - 60_000);
    const [first] = autoQazaWindows(LOCATION, beforeFajr, TODAY.sunrise);
    expect(first).toMatchObject({ prayerId: "isha", date: "2026-03-09" });
  });

  it("covers the last day when `to` is earlier in the day than `from`", () => {
    const from = new Date(TODAY.isha.getTime() + 60_000);
    const to = new Date(TOMORROW.sunrise.getTime() + 60_000);
    expect(autoQazaWindows(LOCATION, from, to).map((w) => [w.prayerId, w.date])).toEqual([
      ["isha", "2026-03-10"],
      ["fajr", "2026-03-11"],
    ]);
  });

  it("is empty for an empty range", () => {
    expect(autoQazaWindows(LOCATION, TODAY.maghrib, TODAY.maghrib)).toEqual([]);
  });
});

describe("shouldAutoQaza", () => {
  it.each([
    ["no log yet", undefined, true],
    ["pending", buildPrayerLog({ status: "pending" }), true],
    ["completed", buildPrayerLog({ status: "completed" }), false],
    ["delayed", buildPrayerLog({ status: "delayed" }), false],
    ["missed", buildPrayerLog({ status: "missed" }), false],
    ["already qaza", buildPrayerLog({ status: "qaza" }), false],
    ["excused day", buildPrayerLog({ status: "pending", isExcused: true }), false],
    ["prayed jam'", buildPrayerLog({ status: "pending", combinedWith: "asr" }), false],
  ])("%s → %s", (_label, log, expected) => {
    expect(shouldAutoQaza(log)).toBe(expected);
  });
});

describe("isAutoQazaDue", () => {
  const isha = { prayerId: "isha" as const, date: "2026-03-10", endsAt: TOMORROW.fajr };

  it("treats a next-day Isha marked before Fajr as last night's Isha", () => {
    const nextDayIsha = buildPrayerLog({
      prayerId: "isha",
      date: "2026-03-11",
      status: "completed",
      updatedAt: new Date(TOMORROW.fajr.getTime() - 3_600_000).toISOString(),
    });
    const getLog = (prayerId: string, date: string) =>
      prayerId === "isha" && date === "2026-03-11" ? nextDayIsha : undefined;
    expect(isAutoQazaDue(isha, getLog)).toBe(false);
  });

  it("still makes Isha qaza when the next-day log was written after Fajr", () => {
    const nextDayIsha = buildPrayerLog({
      prayerId: "isha",
      date: "2026-03-11",
      status: "completed",
      updatedAt: new Date(TOMORROW.isha.getTime() + 60_000).toISOString(),
    });
    expect(
      isAutoQazaDue(isha, (_prayerId, date) => (date === "2026-03-11" ? nextDayIsha : undefined)),
    ).toBe(true);
  });
});

describe("nextDateKey", () => {
  it.each([
    ["2026-03-10", "2026-03-11"],
    ["2026-02-28", "2026-03-01"],
    ["2026-12-31", "2027-01-01"],
  ])("%s → %s", (date, expected) => {
    expect(nextDateKey(date)).toBe(expected);
  });
});

describe("autoQazaActive", () => {
  it("needs the opt-in, a real location and no excused period", () => {
    const on = buildUserPreferences({ autoQazaMissed: true });
    expect(autoQazaActive(on, LOCATION)).toBe(true);
    expect(autoQazaActive(buildUserPreferences(), LOCATION)).toBe(false);
    expect(autoQazaActive({ ...on, activeExcusedReason: "travel" }, LOCATION)).toBe(false);
    expect(autoQazaActive(on, buildStoredLocation({ source: "default" }))).toBe(false);
  });
});

describe("Witr", () => {
  it.each([
    ["explicit auto-qaza yes", { autoQazaWitr: true }, true],
    [
      "explicit auto-qaza no beats Hanafi",
      { autoQazaWitr: false, madhhab: "hanafi" as const },
      false,
    ],
    ["Witr qaza choice", { witrQaza: true, madhhab: "shafii" as const }, true],
    ["Hanafi default", { madhhab: "hanafi" as const }, true],
    ["Shafi'i default", { madhhab: "shafii" as const }, false],
    ["no madhhab, no choice → ask", {}, null],
  ])("%s", (_label, prefs, expected) => {
    expect(autoQazaWitrChoice(buildUserPreferences(prefs))).toBe(expected);
  });

  it("ends at the next Fajr, with Isha, only when included", () => {
    const at = (witr: boolean) =>
      autoQazaWindows(LOCATION, TODAY.isha, TOMORROW.fajr, { witr }).map((w) => w.prayerId);
    expect(at(false)).toEqual(["isha"]);
    expect(at(true)).toEqual(["isha", "witr"]);
  });

  it("is not due on an excused day or when marked after midnight", () => {
    const witr = { prayerId: "witr" as const, date: "2026-03-10", endsAt: TOMORROW.fajr };
    expect(isAutoQazaDue(witr, () => undefined)).toBe(true);
    const excusedIsha = buildPrayerLog({ prayerId: "isha", isExcused: true });
    expect(isAutoQazaDue(witr, (p) => (p === "isha" ? excusedIsha : undefined))).toBe(false);
    const lateWitr = buildPrayerLog({
      prayerId: "witr",
      date: "2026-03-11",
      status: "completed",
      updatedAt: new Date(TOMORROW.fajr.getTime() - 60_000).toISOString(),
    });
    expect(
      isAutoQazaDue(witr, (p, d) => (p === "witr" && d === "2026-03-11" ? lateWitr : undefined)),
    ).toBe(false);
  });

  it("groups Isha and Witr into one notice", () => {
    const groups = groupAutoQazaWindows(
      autoQazaWindows(LOCATION, TODAY.maghrib, TOMORROW.fajr, { witr: true }),
    );
    expect(groups.map((g) => g.prayers)).toEqual([["maghrib"], ["isha", "witr"]]);
  });
});
