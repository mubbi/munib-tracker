import i18n from "@/i18n";
import { gregorianToHijri } from "@/lib/hijri";
import { computeLocationPrayerTimes } from "@/lib/location";
import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { prayerDayAnchor } from "@/lib/time";
import { buildStoredLocation } from "@/test-support/fixtures/location";

import {
  pushAcceptanceHourReminders,
  pushFridayReminder,
  pushQuranRevisionReminders,
  pushWhiteDaysReminders,
} from "./calendar-reminders";

/** London is on UTC in November / December, so these instants read as wall-clock times there. */
const LONDON = buildStoredLocation({ timeZone: "Europe/London" });
const THURSDAY_MORNING = new Date("2026-11-26T08:00:00Z");
const FRIDAY_NOON = new Date("2026-11-27T12:00:00Z");
const FRIDAY_NIGHT = new Date("2026-11-27T21:00:00Z");
/** About a week before the White Days of Rajab 1448. */
const BEFORE_WHITE_DAYS = new Date("2026-12-15T08:00:00Z");

function collect(fill: (out: BuiltReminder[]) => void): BuiltReminder[] {
  const out: BuiltReminder[] = [];
  fill(out);
  return out;
}

describe("pushFridayReminder", () => {
  it("does nothing when disabled", () => {
    expect(collect((out) => pushFridayReminder(out, LONDON, THURSDAY_MORNING, false))).toEqual([]);
  });

  it("schedules the Kahf nudge at 11:00 on the coming Friday", () => {
    const [reminder, ...rest] = collect((out) =>
      pushFridayReminder(out, LONDON, THURSDAY_MORNING, true),
    );
    expect(rest).toEqual([]);
    expect(reminder).toMatchObject({
      id: "friday:2026-11-27",
      fireAt: new Date("2026-11-27T11:00:00Z"),
      title: i18n.t("notif.reminders.fridayTitle"),
      route: "/quran/18",
      repeat: "date",
    });
  });

  it("moves to next Friday once today's nudge has passed", () => {
    const ids = collect((out) => pushFridayReminder(out, LONDON, FRIDAY_NOON, true)).map(
      (r) => r.id,
    );
    expect(ids).toEqual(["friday:2026-12-04"]);
  });
});

describe("pushWhiteDaysReminders", () => {
  it("does nothing when disabled", () => {
    expect(collect((out) => pushWhiteDaysReminders(out, LONDON, THURSDAY_MORNING, false))).toEqual(
      [],
    );
  });

  it("schedules 05:30 on each upcoming Hijri 13th–15th", () => {
    const reminders = collect((out) =>
      pushWhiteDaysReminders(out, LONDON, BEFORE_WHITE_DAYS, true),
    );
    expect(reminders).toHaveLength(3);
    for (const reminder of reminders) {
      const fireAt = reminder.fireAt;
      expect(fireAt.getTime()).toBeGreaterThan(BEFORE_WHITE_DAYS.getTime());
      expect(fireAt.toISOString().slice(11, 16)).toBe("05:30");
      const day = prayerDayAnchor(fireAt, LONDON.timeZone);
      expect([13, 14, 15]).toContain(gregorianToHijri(day).day);
      expect(reminder.id).toBe(`whiteDays:${fireAt.toISOString().slice(0, 10)}`);
    }
  });

  it("skips a White Day whose morning has already passed", () => {
    const first = collect((out) => pushWhiteDaysReminders(out, LONDON, BEFORE_WHITE_DAYS, true))[0];
    expect(first).toBeDefined();
    const later = new Date((first as BuiltReminder).fireAt.getTime() + 6 * 3600_000);
    const ids = collect((out) => pushWhiteDaysReminders(out, LONDON, later, true)).map((r) => r.id);
    expect(ids).not.toContain((first as BuiltReminder).id);
    expect(ids).toHaveLength(2);
  });
});

describe("pushAcceptanceHourReminders", () => {
  const fridayTimes = computeLocationPrayerTimes(
    LONDON,
    prayerDayAnchor(FRIDAY_NOON, "Europe/London"),
  );

  it("needs the preference and a real location", () => {
    expect(
      collect((out) => pushAcceptanceHourReminders(out, LONDON, THURSDAY_MORNING, false)),
    ).toEqual([]);
    const fallback = buildStoredLocation({ timeZone: "Europe/London", source: "default" });
    expect(
      collect((out) => pushAcceptanceHourReminders(out, fallback, THURSDAY_MORNING, true)),
    ).toEqual([]);
  });

  it("schedules Asr and the middle of the window on the coming Friday", () => {
    const reminders = collect((out) =>
      pushAcceptanceHourReminders(out, LONDON, THURSDAY_MORNING, true),
    );
    expect(reminders.map((r) => r.id)).toEqual([
      "fridayAcceptance:asr:2026-11-27",
      "fridayAcceptance:mid:2026-11-27",
    ]);
    expect(reminders[0]?.fireAt).toEqual(fridayTimes.asr);
    expect(reminders[0]?.body).toBe(i18n.t("notif.reminders.acceptanceHourBodyAsr"));
    expect(reminders[1]?.body).toBe(i18n.t("notif.reminders.acceptanceHourBodyMid"));
  });

  it("keeps only the mid-window nudge once Asr has passed", () => {
    const afterAsr = new Date(fridayTimes.asr.getTime() + 10 * 60_000);
    const ids = collect((out) => pushAcceptanceHourReminders(out, LONDON, afterAsr, true)).map(
      (r) => r.id,
    );
    expect(ids).toEqual(["fridayAcceptance:mid:2026-11-27"]);
  });

  it("moves to next Friday after Maghrib", () => {
    const ids = collect((out) => pushAcceptanceHourReminders(out, LONDON, FRIDAY_NIGHT, true)).map(
      (r) => r.id,
    );
    expect(ids).toEqual(["fridayAcceptance:asr:2026-12-04", "fridayAcceptance:mid:2026-12-04"]);
  });
});

describe("pushQuranRevisionReminders", () => {
  const options = {
    revisionReminderEnabled: true,
    // 28 Nov is absent: nothing due that day.
    revisionDueByDay: { "2026-11-26": 3, "2026-11-27": 2 },
    revisionTajweedDueByDay: { "2026-11-27": true },
  };

  function run(now: Date, opts: object, excused = false): BuiltReminder[] {
    return collect((out) =>
      pushQuranRevisionReminders(out, LONDON, now, 3, opts as never, excused),
    );
  }

  it("does nothing when off or when nothing is due", () => {
    expect(run(THURSDAY_MORNING, { ...options, revisionReminderEnabled: false })).toEqual([]);
    expect(run(THURSDAY_MORNING, { revisionReminderEnabled: true })).toEqual([]);
  });

  it("adds one 09:00 nudge per day with due ayahs, with the tajweed line when due", () => {
    const reminders = run(THURSDAY_MORNING, options);
    expect(reminders.map((r) => [r.id, r.fireAt.toISOString()])).toEqual([
      ["quran-revision:2026-11-26", "2026-11-26T09:00:00.000Z"],
      ["quran-revision:2026-11-27", "2026-11-27T09:00:00.000Z"],
    ]);
    expect(reminders[0]?.body).toBe(i18n.t("quranCompanion.reminder.body", { count: 3 }));
    expect(reminders[1]?.body).toBe(i18n.t("tajweedCoaching.reminder.body", { count: 2 }));
  });

  it("drops the tajweed line during an excused period and skips passed mornings", () => {
    const reminders = run(new Date("2026-11-26T15:00:00Z"), options, true);
    expect(reminders.map((r) => r.id)).toEqual(["quran-revision:2026-11-27"]);
    expect(reminders[0]?.body).toBe(i18n.t("quranCompanion.reminder.body", { count: 2 }));
  });
});
