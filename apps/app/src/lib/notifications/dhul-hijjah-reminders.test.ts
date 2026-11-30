import type { UserPreferences } from "@munib-tracker/shared/types";

import type { BuiltReminder } from "@/lib/notifications/build-reminders";
import { pushDhulHijjahReminders } from "@/lib/notifications/dhul-hijjah-reminders";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import {
  buildNotificationPreferences,
  buildUserPreferences,
} from "@/test-support/fixtures/preferences";
import { DHUL_HIJJAH_1448 as DH, noonOf } from "@/test-support/fixtures/seasonal";

/** Local timezone so the Hijri day and the reminder day agree in every CI zone. */
const LOCATION = buildStoredLocation({ timeZone: undefined });

function prefsWith(
  notif: Partial<UserPreferences["notificationPrefs"]>,
  extra: Partial<UserPreferences> = {},
): UserPreferences {
  return buildUserPreferences({
    notificationPrefs: buildNotificationPreferences(notif),
    madhhab: "hanafi",
    ...extra,
  });
}

function run(prefs: UserPreferences, now: Date, daysAhead = 1): BuiltReminder[] {
  const out: BuiltReminder[] = [];
  pushDhulHijjahReminders(out, prefs, LOCATION, now, daysAhead, {
    dhulHijjah: { intendsUdhiyahByYear: {} },
  });
  return out;
}

const atHour = (date: string, hour: number) =>
  new Date(noonOf(date).getTime() + (hour - 12) * 3600_000);

describe("pushDhulHijjahReminders — edge cases", () => {
  it("skips reminders whose time already passed today", () => {
    const morning = run(prefsWith({}), atHour(DH.arafah, 6)).map((r) => r.id);
    expect(morning).toContain(`dhulHijjah:day:${DH.arafah}`);
    const late = run(prefsWith({}), atHour(DH.arafah, 23)).map((r) => r.id);
    expect(late).not.toContain(`dhulHijjah:day:${DH.arafah}`);
  });

  it("sends only takbir reminders when the seasonal cards are off", () => {
    const ids = run(prefsWith({ dhulHijjah: false, takbirTashriq: true }), atHour(DH.eid, 1)).map(
      (r) => r.id,
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.startsWith(`takbirTashriq:${DH.eid}:`))).toBe(true);
  });

  it("uses every school's takbir window when no madhhab is chosen", () => {
    const prefs = prefsWith({ dhulHijjah: false, takbirTashriq: true }, { madhhab: null });
    const arafah = run(prefs, atHour(DH.arafah, 1)).map((r) => r.id);
    // The union of views starts at Fajr of Arafah (only Maliki starts later).
    expect(arafah).toContain(`takbirTashriq:${DH.arafah}:fajr`);
  });

  it("never schedules takbir for the default (unchosen) location", () => {
    const out: BuiltReminder[] = [];
    pushDhulHijjahReminders(
      out,
      prefsWith({ dhulHijjah: false, takbirTashriq: true }),
      buildStoredLocation({ timeZone: undefined, source: "default" }),
      atHour(DH.eid, 1),
      1,
      { dhulHijjah: { intendsUdhiyahByYear: {} } },
    );
    expect(out).toEqual([]);
  });
});
