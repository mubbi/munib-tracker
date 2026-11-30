import { computeLocationPrayerTimes } from "@/lib/location";
import { AUTO_QAZA_ROUTE, pushAutoQazaReminders } from "@/lib/notifications/auto-qaza-reminders";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { budgetPriority } from "@/lib/notifications/reminder-budget";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";

const LOCATION = buildStoredLocation();
const TIMES = computeLocationPrayerTimes(LOCATION, new Date(2026, 2, 10));
/** Mid-Dhuhr: the next ends are Dhuhr (at Asr), Asr (at Maghrib), … */
const NOW = new Date(TIMES.dhuhr.getTime() + 10 * 60_000);

function run(
  prefs = buildUserPreferences({ autoQazaMissed: true }),
  settled: string[] = [],
  location = LOCATION,
): BuiltReminder[] {
  const out: BuiltReminder[] = [];
  pushAutoQazaReminders(out, prefs, location, NOW, 1, { autoQazaSettled: settled });
  return out;
}

describe("auto-qaza notices", () => {
  it("arms one tier-1 notice per unmarked fard at the moment its time ends", () => {
    const reminders = run();
    expect(reminders.slice(0, 2)).toEqual([
      expect.objectContaining({
        id: "autoQaza:dhuhr:2026-03-10",
        fireAt: TIMES.asr,
        title: "Dhuhr added to Qaza",
        channelId: "qaza",
        repeat: "date",
        route: AUTO_QAZA_ROUTE,
      }),
      expect.objectContaining({ id: "autoQaza:asr:2026-03-10", fireAt: TIMES.maghrib }),
    ]);
    expect(reminders[0]?.body).toContain("Asr");
    expect(reminders[0]?.priority).toBeLessThan(budgetPriority(2, 0));
  });

  it("skips Salah that are already settled", () => {
    const ids = run(undefined, ["dhuhr:2026-03-10"]).map((r) => r.id);
    expect(ids).not.toContain("autoQaza:dhuhr:2026-03-10");
    expect(ids).toContain("autoQaza:asr:2026-03-10");
  });

  it("arms nothing when off, muted, excused or without a real location", () => {
    expect(run(buildUserPreferences())).toEqual([]);
    expect(
      run(
        buildUserPreferences({
          autoQazaMissed: true,
          notificationPrefs: buildNotificationPreferences({ masterEnabled: false }),
        }),
      ),
    ).toEqual([]);
    expect(
      run(buildUserPreferences({ autoQazaMissed: true, activeExcusedReason: "hayd" })),
    ).toEqual([]);
    expect(run(undefined, [], buildStoredLocation({ source: "default" }))).toEqual([]);
  });

  it("folds Witr into the Isha notice when the madhhab counts it", () => {
    const hanafi = buildUserPreferences({ autoQazaMissed: true, madhhab: "hanafi" });
    const fajr = computeLocationPrayerTimes(LOCATION, new Date(2026, 2, 11)).fajr;
    const isha = run(hanafi).find((r) => r.fireAt.getTime() === fajr.getTime());
    expect(isha).toMatchObject({
      id: "autoQaza:isha:2026-03-10",
      title: "Isha and Witr added to Qaza",
    });
    expect(run(hanafi).filter((r) => r.fireAt.getTime() === fajr.getTime())).toHaveLength(1);
  });

  it("arms a Witr-only notice once Isha is settled, and none for Shafi'i", () => {
    const hanafi = buildUserPreferences({ autoQazaMissed: true, madhhab: "hanafi" });
    const witrOnly = run(hanafi, ["isha:2026-03-10"]).find((r) => r.id.includes(":witr:"));
    expect(witrOnly).toMatchObject({ id: "autoQaza:witr:2026-03-10", title: "Witr added to Qaza" });
    const shafii = buildUserPreferences({ autoQazaMissed: true, madhhab: "shafii" });
    expect(run(shafii, ["isha:2026-03-10"]).some((r) => r.id.includes(":witr:"))).toBe(false);
  });
});
