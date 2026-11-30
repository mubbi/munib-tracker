import type { PrayerLog, QazaPrayer, UserPreferences } from "@munib-tracker/shared/types";
import {
  addDays,
  getLocalDateString,
  type WitrPrefsInput,
  witrQazaDefault,
  witrStatusFor,
} from "@munib-tracker/shared/utils";

import { computeLocationPrayerTimes, type StoredLocation } from "@/lib/location";
import { hasCompletePrayerDay, hasEstimatedTimes, isValidPrayerTime } from "@/lib/prayer-times";
import { prayerDayAnchor, shiftPrayerDay } from "@/lib/time";

/**
 * Auto-qaza (opt-in): once a fard's time is over and it is still unmarked, it is
 * marked missed and added to the qaza counter (flagged `autoQaza`). A Salah's
 * time ends when the next one begins — Fajr at sunrise, Isha (and Witr, when
 * included) at the next Fajr.
 *
 * Pure rules only (no stores, no storage) so the reminder builder, the
 * foreground pass and tests share one definition of "this Salah's time is over".
 *
 * Polar regions (owner decision, `docs/proofs/polar-salah-times.md` §8): a day is
 * judged only when every one of its times really occurs there. A day with any
 * time missing — or estimated by the user's polar method — is never judged, and
 * neither is a night that ends at an estimated or missing Fajr.
 */

/** How far back a pass looks after the app was closed for a while. */
export const AUTO_QAZA_MAX_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export type AutoQazaWindow = {
  prayerId: QazaPrayer;
  /** Local calendar day the Salah is logged under (YYYY-MM-DD). */
  date: string;
  /** When its time ends: the moment it becomes qaza. */
  endsAt: Date;
};

export function isAutoQazaEnabled(prefs: Pick<UserPreferences, "autoQazaMissed">): boolean {
  return prefs.autoQazaMissed === true;
}

/**
 * Whether auto-qaza covers Witr: the explicit auto-qaza choice, else the Witr
 * qaza choice, else the madhhab's default (on only for Hanafi). `null` = no
 * madhhab and no choice yet — Witr is left alone and the user is asked.
 */
export function autoQazaWitrChoice(
  prefs: WitrPrefsInput & Pick<UserPreferences, "autoQazaWitr">,
): boolean | null {
  if (typeof prefs.autoQazaWitr === "boolean") return prefs.autoQazaWitr;
  if (typeof prefs.witrQaza === "boolean") return prefs.witrQaza;
  if (witrStatusFor(prefs) == null) return null;
  return witrQazaDefault(prefs);
}

/** Stable id of the "added to Qaza" notification for one Salah on one day. */
export function autoQazaReminderId(prayerId: QazaPrayer, date: string): string {
  return `autoQaza:${prayerId}:${date}`;
}

export function isAutoQazaReminderId(id: string): boolean {
  return id.startsWith("autoQaza:");
}

/** `prayerId:date` — the key both the pass and the reminder builder use per Salah. */
export function autoQazaKey(prayerId: QazaPrayer, date: string): string {
  return `${prayerId}:${date}`;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Every fard whose time ends inside `(from, to]`, oldest first. Times come from
 * the stored location (never the Makkah display default — callers check that).
 */
export function autoQazaWindows(
  location: StoredLocation,
  from: Date,
  to: Date,
  options: { witr?: boolean } = {},
): AutoQazaWindow[] {
  if (to.getTime() <= from.getTime()) return [];
  const windows: AutoQazaWindow[] = [];
  // Start a day early: yesterday's Isha ends at today's Fajr. Anchors are
  // normalized to midnight (without a time zone the anchor is the instant itself).
  let day = shiftPrayerDay(startOfDay(prayerDayAnchor(from, location.timeZone)), -1);
  const lastDay = startOfDay(prayerDayAnchor(to, location.timeZone));

  for (let guard = 0; guard < 40 && day.getTime() <= lastDay.getTime(); guard += 1) {
    const times = computeLocationPrayerTimes(location, day);
    const nextDay = shiftPrayerDay(day, 1);
    const nextTimes = computeLocationPrayerTimes(location, nextDay);
    const nextFajr = nextTimes.fajr;
    // Conservative: nothing is judged on a missing or an estimated time.
    const judgeable =
      hasCompletePrayerDay(times) &&
      !hasEstimatedTimes(times) &&
      isValidPrayerTime(nextFajr) &&
      !hasEstimatedTimes(nextTimes);
    if (judgeable) {
      const date = getLocalDateString(day);
      const ends: [QazaPrayer, Date][] = [
        ["fajr", times.sunrise],
        ["dhuhr", times.asr],
        ["asr", times.maghrib],
        ["maghrib", times.isha],
        ["isha", nextFajr],
      ];
      // Witr's time runs from after Isha until Fajr.
      if (options.witr) ends.push(["witr", nextFajr]);
      for (const [prayerId, endsAt] of ends) {
        const at = endsAt.getTime();
        if (Number.isNaN(at) || at <= from.getTime() || at > to.getTime()) continue;
        windows.push({ prayerId, date, endsAt });
      }
    }
    day = nextDay;
  }
  return windows.sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime());
}

/**
 * True when a logged (or never-logged) Salah should become qaza once its time
 * ends: nothing was marked, the day isn't excused, and it isn't prayed jam'
 * (a combined Salah legitimately runs into its partner's time).
 */
export function shouldAutoQaza(log: PrayerLog | undefined): boolean {
  if (!log) return true;
  if (log.status !== "pending") return false;
  if (log.isExcused) return false;
  if (log.combinedWith) return false;
  return true;
}

/**
 * The tracker files logs by calendar day, so an Isha (or Witr) marked after
 * midnight lands on the next date. A next-day log written before that day's Fajr
 * can only be last night's — treat last night's as prayed.
 */
export function ishaLoggedAfterMidnight(
  nextDayIshaLog: PrayerLog | undefined,
  nextDayFajr: Date,
): boolean {
  if (!nextDayIshaLog || nextDayIshaLog.status === "pending") return false;
  const at = Date.parse(nextDayIshaLog.updatedAt);
  return !Number.isNaN(at) && at < nextDayFajr.getTime();
}

/** The local day after `date` (YYYY-MM-DD); throws a RangeError on a malformed key. */
export function nextDateKey(date: string): string {
  return addDays(date, 1);
}

/**
 * True when this ended window's Salah should be marked Qaza. `getLog` reads a
 * fard's log for a day (the next day's Isha is checked for after-midnight marks).
 */
export function isAutoQazaDue(
  window: AutoQazaWindow,
  getLog: (prayerId: QazaPrayer, date: string) => PrayerLog | undefined,
): boolean {
  if (!shouldAutoQaza(getLog(window.prayerId, window.date))) return false;
  if (window.prayerId === "witr") {
    // Day-level excuses are written on the fard logs only.
    if (getLog("isha", window.date)?.isExcused) return false;
  }
  if (window.prayerId === "isha" || window.prayerId === "witr") {
    return !ishaLoggedAfterMidnight(
      getLog(window.prayerId, nextDateKey(window.date)),
      window.endsAt,
    );
  }
  return true;
}

/** One notice: Salah of the same day whose time ends together (Isha + Witr at Fajr). */
export type AutoQazaGroup = {
  prayers: QazaPrayer[];
  date: string;
  endsAt: Date;
};

/** Groups windows that end at the same moment on the same day, keeping order. */
export function groupAutoQazaWindows(windows: readonly AutoQazaWindow[]): AutoQazaGroup[] {
  const groups: AutoQazaGroup[] = [];
  for (const window of windows) {
    const last = groups[groups.length - 1];
    if (last && last.date === window.date && last.endsAt.getTime() === window.endsAt.getTime()) {
      last.prayers.push(window.prayerId);
    } else {
      groups.push({ prayers: [window.prayerId], date: window.date, endsAt: window.endsAt });
    }
  }
  return groups;
}

/** True when auto-qaza can judge anything right now (opted in, real location, not excused). */
export function autoQazaActive(
  prefs: Pick<UserPreferences, "autoQazaMissed" | "activeExcusedReason">,
  location: Pick<StoredLocation, "source">,
): boolean {
  if (!isAutoQazaEnabled(prefs)) return false;
  if (prefs.activeExcusedReason != null) return false;
  return location.source !== "default";
}
