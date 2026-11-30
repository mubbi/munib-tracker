import { buildWidgetSnapshot } from "@/lib/appSurfaces/widgets/buildWidgetSnapshot";
import {
  markEstimatedCountdown,
  spokenEstimatedTime,
  unmarkCountdown,
  withEstimatedCaption,
} from "@/lib/appSurfaces/widgets/estimated-time";
import { resolveSnapshotAt } from "@/lib/appSurfaces/widgets/resolveSnapshotAt";
import { buildLiveActivityState } from "@/lib/live-activity/state";
import { DEFAULT_LOCATION, type StoredLocation } from "@/lib/location";
import { buildOngoingNotificationState } from "@/lib/ongoing-notification/state";

/**
 * D79 polar-region estimates on native surfaces: the snapshot carries the flags,
 * the caption + spoken template strings, a marked countdown and spoken
 * accessibility labels; Live Activity / ongoing notification strings add the
 * caption. A normal location is the control: nothing changes there.
 */
const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name] ?? ""));

const MAKKAH: StoredLocation = { ...DEFAULT_LOCATION, timeZone: "Asia/Riyadh" };
/** Tromsø under the midnight sun, with the default polar estimate method. */
const TROMSO: StoredLocation = {
  ...DEFAULT_LOCATION,
  latitude: 69.65,
  longitude: 18.96,
  label: "Tromsø",
  timeZone: "Europe/Oslo",
};
/** 18:00 in Tromsø on 21 June: Maghrib / Isha don't occur astronomically. */
const JUNE_EVENING = new Date("2026-06-21T16:00:00.000Z");

type Input = Parameters<typeof buildWidgetSnapshot>[0];

function build(location: StoredLocation, now = JUNE_EVENING) {
  return buildWidgetSnapshot({
    location,
    locationDenied: false,
    locale: "en",
    translationLocale: "en",
    calendar: "hijri",
    timeFormat: "24",
    theme: { isDark: false, primaryColor: "#059669", followsSystem: true },
    salahCompleted: 0,
    salahTotal: 5,
    prayerStatus: {},
    streakDays: 0,
    qazaRemaining: 0,
    qazaCompletedToday: 0,
    qazaTargetToday: 0,
    khatmPlan: null,
    khatmAyahsRead: 0,
    tasbeehToday: null,
    fridayChecklistDone: {},
    t: t as Input["t"],
    now,
  });
}

describe("estimated-time helpers", () => {
  it("marks a countdown once, and only when estimated", () => {
    expect(markEstimatedCountdown("in 2 h", true)).toBe("≈ in 2 h");
    expect(markEstimatedCountdown("≈ in 2 h", true)).toBe("≈ in 2 h");
    expect(markEstimatedCountdown("in 2 h", false)).toBe("in 2 h");
    expect(markEstimatedCountdown("", true)).toBe("");
    expect(unmarkCountdown("≈ in 2 h")).toBe("in 2 h");
    expect(unmarkCountdown("in 2 h")).toBe("in 2 h");
  });

  it("speaks an estimated time in words and leaves others alone", () => {
    expect(spokenEstimatedTime("≈20:34", true, "{{time}} (estimated)")).toBe("20:34 (estimated)");
    expect(spokenEstimatedTime("≈20:34", true, "{{time}} (تقديري)")).toBe("20:34 (تقديري)");
    expect(spokenEstimatedTime("≈20:34", true, undefined)).toBe("20:34 (estimated)");
    expect(spokenEstimatedTime("20:34", false, "{{time}} (estimated)")).toBe("20:34");
  });

  it("adds the caption to a time line only when estimated", () => {
    expect(withEstimatedCaption("at ≈20:34", true, "Estimated")).toBe("at ≈20:34 · Estimated");
    expect(withEstimatedCaption("at ≈20:34", true, "")).toBe("at ≈20:34 · Estimated");
    expect(withEstimatedCaption("at 20:34", false, "Estimated")).toBe("at 20:34");
  });
});

describe("snapshot for native surfaces (D79)", () => {
  it("ships the caption and the spoken template for native code", () => {
    const { strings } = build(MAKKAH);
    expect(strings.estimated).toBe("Estimated");
    // `{{time}}` stays literal: Swift / Kotlin fill it.
    expect(strings.timeEstimated).toBe("{{time}} (estimated)");
  });

  it("control: a normal location carries no estimate flags and no ≈", () => {
    const snapshot = build(MAKKAH);
    const json = JSON.stringify({
      nextPrayer: snapshot.nextPrayer,
      schedule: snapshot.schedule,
      ramadan: snapshot.ramadan,
    });
    expect(json).not.toContain("≈");
    expect(json).not.toContain('"estimated":true');
    expect(json).not.toContain("Estimated");
    expect(snapshot.nextPrayer.countdownLabel.startsWith("≈")).toBe(false);
  });

  it("Tromsø in June: rows, next Salah and countdown are marked; labels say it in words", () => {
    const snapshot = build(TROMSO);
    const estimatedRows = snapshot.schedule.rows.filter((row) => row.estimated);
    expect(estimatedRows.length).toBeGreaterThan(0);
    for (const row of estimatedRows) expect(row.time.startsWith("≈")).toBe(true);
    for (const row of snapshot.schedule.rows.filter((r) => !r.estimated)) {
      expect(row.time.startsWith("≈")).toBe(false);
    }
    expect(snapshot.schedule.accessibilityLabel).toContain("(estimated)");
    expect(snapshot.schedule.accessibilityLabel).not.toContain("≈");

    const { nextPrayer } = snapshot;
    expect(nextPrayer.estimated).toBe(true);
    expect(nextPrayer.prayerTime.startsWith("≈")).toBe(true);
    expect(nextPrayer.countdownLabel.startsWith("≈ ")).toBe(true);
    expect(nextPrayer.lockScreenDetail).toBe(nextPrayer.countdownLabel);
    expect(nextPrayer.accessibilityLabel).toContain("(estimated)");
    expect(nextPrayer.accessibilityLabel).not.toContain("≈");
  });

  it("Tromsø in June: suhoor / iftar carry their flags, the spoken label says estimated", () => {
    const { ramadan } = build(TROMSO);
    expect(ramadan.suhoorEstimated || ramadan.iftarEstimated).toBe(true);
    if (ramadan.suhoorEstimated) expect(ramadan.suhoorTime.startsWith("≈")).toBe(true);
    if (ramadan.iftarEstimated) expect(ramadan.iftarTime.startsWith("≈")).toBe(true);
    expect(ramadan.accessibilityLabel).toContain("(estimated)");
    expect(ramadan.accessibilityLabel).not.toContain("≈");
    if (ramadan.targetEstimated && ramadan.countdownLabel) {
      expect(ramadan.countdownLabel.startsWith("≈ ")).toBe(true);
    }
  });

  it("the time resolver moves the flag to the row that becomes next", () => {
    const snapshot = build(TROMSO);
    const rows = snapshot.schedule.rows;
    const nextIndex = rows.findIndex((row) => row.atMs > JUNE_EVENING.getTime());
    const after = rows[nextIndex];
    expect(after).toBeDefined();
    if (!after) return;
    // One minute after that Adhan, the following row is next.
    const resolved = resolveSnapshotAt(snapshot, new Date(after.atMs + 60_000), { t });
    const newNext = rows.slice(nextIndex + 1).find((row) => row.atMs > after.atMs + 60_000);
    if (!newNext) return; // after Isha the next Salah is tomorrow's — covered elsewhere
    expect(resolved.nextPrayer.prayerId).toBe(newNext.id);
    expect(resolved.nextPrayer.estimated).toBe(newNext.estimated === true);
    expect(resolved.nextPrayer.countdownLabel.startsWith("≈ ")).toBe(newNext.estimated === true);
    expect(resolved.nextPrayer.accessibilityLabel).not.toContain("≈");
    expect(resolved.nextPrayer.currentEstimated).toBe(after.estimated === true);
  });
});

describe("Live Activity / ongoing notification strings (D79)", () => {
  it("add the caption to the shown time and mark the countdown caption", () => {
    const snapshot = build(TROMSO);
    const live = buildLiveActivityState(snapshot, JUNE_EVENING);
    const ongoing = buildOngoingNotificationState(snapshot, JUNE_EVENING);
    const shownEstimated =
      live.phase === "upcoming"
        ? snapshot.nextPrayer.estimated === true
        : snapshot.nextPrayer.currentEstimated === true;
    expect(live.prayerTimeLabel.endsWith(" · Estimated")).toBe(shownEstimated);
    expect(live.prayerTime.startsWith("≈")).toBe(shownEstimated);
    // The countdown always runs toward the next Salah — an estimate here.
    expect(snapshot.nextPrayer.estimated).toBe(true);
    expect(live.remainingLabel.startsWith("≈ ")).toBe(true);
    expect(ongoing.remainingLabel.startsWith("≈ ")).toBe(true);
    if (ongoing.phase === "upcoming") {
      expect(ongoing.prayerTimeLabel.endsWith(" · Estimated")).toBe(true);
    }
  });

  it("an estimate shown in the mark window (current Salah) also gets the caption", () => {
    const snapshot = build(TROMSO);
    const forced = {
      ...snapshot,
      nextPrayer: {
        ...snapshot.nextPrayer,
        currentPrayerId: "maghrib",
        currentPrayerName: "Maghrib",
        currentPrayerTime: "≈23:10",
        currentPrayerTimeLabel: "at ≈23:10",
        currentPrayerAtMs: JUNE_EVENING.getTime() - 60_000,
        currentEstimated: true,
      },
    };
    const live = buildLiveActivityState(forced, JUNE_EVENING);
    expect(live.phase).toBe("markSalah");
    expect(live.prayerTimeLabel).toBe("at ≈23:10 · Estimated");
  });

  it("control: unchanged at a normal location", () => {
    const snapshot = build(MAKKAH);
    const live = buildLiveActivityState(snapshot, JUNE_EVENING);
    const ongoing = buildOngoingNotificationState(snapshot, JUNE_EVENING);
    expect(live.prayerTimeLabel).not.toContain("Estimated");
    expect(live.remainingLabel.startsWith("≈")).toBe(false);
    expect(ongoing.prayerTimeLabel).not.toContain("Estimated");
    expect(JSON.stringify(live)).not.toContain("≈");
  });
});
