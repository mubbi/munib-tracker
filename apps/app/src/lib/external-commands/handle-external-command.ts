import type { ObligatoryPrayer, PrayerStatus } from "@munib-tracker/shared/types";
import { addDays, getLocalDateString } from "@munib-tracker/shared/utils";

import { PrayerRepository } from "@/db";
import { AUTO_QAZA_MAX_LOOKBACK_MS } from "@/lib/auto-qaza/rules";
import { computeLocationPrayerTimes, type StoredLocation } from "@/lib/location";
import { hasValidPrayerTimes } from "@/lib/prayer-times";
import { prayerDayAnchor } from "@/lib/timezone-anchor";
import { locationStore } from "@/stores/location-store";
import { trackerStore } from "@/stores/tracker-store";

import { isObligatoryPrayerId, resolveMarkableObligatoryPrayer } from "./resolve-markable-prayer";
import type { CommandResult, ExternalCommand } from "./types";

export type HandleExternalCommandOptions = {
  /** When true, skip execution (pin lock) but do not treat as failure. */
  defer?: boolean;
  now?: Date;
};

/**
 * How many calendar days back a named mark (`mark-prayer`) may target.
 *
 * A Salah is logged under the day its time began, and Isha's time runs until
 * the next Fajr — the same window auto-qaza waits out before it judges a Salah
 * missed (`autoQazaWindows`: Isha ends at the next day's Fajr). So an Isha
 * reminder tapped after midnight, or an iOS action (`opensAppToForeground:
 * false`) only drained at the next foreground, still names yesterday. Marking
 * that day — instead of rejecting it — keeps auto-qaza from turning a prayed
 * Isha into a missed one (+1 Qaza). Anything older, or in the future, is a
 * stale or malformed payload and is still rejected.
 *
 * Counted from the day the command was issued (`commandIssuedAt`), so a tap
 * that sat in the native queue for days is still judged against its own day.
 */
export const MARK_COMMAND_MAX_DAYS_BACK = 1;

/**
 * How old a native `enqueuedAt` stamp may be and still be trusted: the auto-qaza
 * look-back (7 days). Auto-qaza never judges a Salah older than that, so within
 * it a queued tap is the user's own word against an automatic "missed" (marking
 * it completed also takes back the auto-added Qaza). An older stamp is more
 * likely a clock change or a stuck queue than a real tap, so it is ignored and
 * the command is judged at drain time, exactly like an unstamped legacy item.
 */
export const ENQUEUED_AT_MAX_AGE_MS = AUTO_QAZA_MAX_LOOKBACK_MS;

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The instant a command was issued (MOB-Q-1): its native `enqueuedAt` stamp,
 * or `now` when the stamp is missing (older native builds, items queued before
 * an update), not a finite number, in the future (the clock went back) or
 * older than `ENQUEUED_AT_MAX_AGE_MS`.
 */
export function commandIssuedAt(command: ExternalCommand, now: Date): Date {
  const stamp: unknown = command.enqueuedAt;
  if (typeof stamp !== "number" || !Number.isFinite(stamp)) return now;
  const age = now.getTime() - stamp;
  if (age < 0 || age > ENQUEUED_AT_MAX_AGE_MS) return now;
  return new Date(stamp);
}

type PrayerTimes = ReturnType<typeof computeLocationPrayerTimes>;

/** Today's prayer times at the active location, or null when unknown (polar night, bad location). */
function todaysTimes(location: StoredLocation, now: Date): PrayerTimes | null {
  try {
    const times = computeLocationPrayerTimes(location, prayerDayAnchor(now, location.timeZone));
    return hasValidPrayerTimes(times) ? times : null;
  } catch {
    return null;
  }
}

/**
 * True when `prayerId`'s Adhan today is still ahead of `now`. A named mark from
 * a widget row, Siri ("Mark Isha") or the watch must not log a Salah before its
 * time has begun. Unknown times never block.
 */
function hasNotStarted(times: PrayerTimes | null, prayerId: ObligatoryPrayer, now: Date): boolean {
  const at = times?.[prayerId];
  return at instanceof Date && now.getTime() < at.getTime();
}

/** Between midnight and Fajr the running Salah is last night's Isha (logged under yesterday). */
function isBeforeFajr(times: PrayerTimes | null, now: Date): boolean {
  return times != null && now.getTime() < times.fajr.getTime();
}

/** The prayer day a Salah running at `now` belongs to. */
function prayerDayFor(
  prayerId: ObligatoryPrayer,
  today: string,
  times: PrayerTimes | null,
  now: Date,
): string {
  return prayerId === "isha" && isBeforeFajr(times, now) ? addDays(today, -1) : today;
}

type DayState = { status: PrayerStatus; excused: boolean };

/** One Salah's state on `date`: the tracker's in-memory day, else the stored log. */
async function dayState(date: string, prayerId: ObligatoryPrayer): Promise<DayState> {
  const tracker = trackerStore.getState();
  if (date === tracker.date) {
    return {
      status: tracker.prayerStatus[prayerId] ?? "pending",
      excused: tracker.excusedReason != null,
    };
  }
  const log = await PrayerRepository.getLog(prayerId, date);
  return { status: log?.status ?? "pending", excused: log?.isExcused === true };
}

/** Fard statuses for `date` (the resolver for "mark current" needs the whole day). */
async function dayStatuses(date: string): Promise<Record<string, PrayerStatus>> {
  const tracker = trackerStore.getState();
  if (date === tracker.date) return tracker.prayerStatus;
  const statuses: Record<string, PrayerStatus> = {};
  for (const log of await PrayerRepository.getByDate(date)) statuses[log.prayerId] = log.status;
  return statuses;
}

export async function handleExternalCommand(
  command: ExternalCommand,
  options: HandleExternalCommandOptions = {},
): Promise<CommandResult | "deferred"> {
  if (options.defer) return "deferred";

  const tracker = trackerStore.getState();
  if (!tracker.isReady) {
    await tracker.load();
  }

  const locationState = locationStore.getState();
  if (!locationState.isReady) {
    await locationState.load();
  }

  const refreshedTracker = trackerStore.getState();
  if (!refreshedTracker.isReady) {
    return { ok: false, reason: "not_ready" };
  }

  const location = locationStore.getState().location;
  // Judge the command as of the tap (its native `enqueuedAt`), not the drain: a
  // 23:55 "mark current" drained at 06:30 is Isha, not Fajr. Unstamped → now.
  const at = commandIssuedAt(command, options.now ?? new Date());
  // The calendar day of `at` — not `tracker.date`, which can still be
  // yesterday when a command is drained before the midnight rollover refresh.
  const today = getLocalDateString(at);
  const times = todaysTimes(location, at);

  let prayerId: ObligatoryPrayer;
  let date: string;

  if (command.type === "mark-current-obligatory") {
    if (today === refreshedTracker.date && refreshedTracker.excusedReason != null) {
      return { ok: false, reason: "excused" };
    }
    const resolved = resolveMarkableObligatoryPrayer(location, at, await dayStatuses(today));
    if (!resolved) return { ok: false, reason: "already_done" };
    prayerId = resolved;
    // "Mark current" at 00:20 is last night's Isha, not tonight's.
    date = prayerDayFor(prayerId, today, times, at);
  } else if (command.type === "mark-prayer") {
    if (typeof command.date !== "string" || !DATE_KEY.test(command.date)) {
      return { ok: false, reason: "invalid_date" };
    }
    const earliest = addDays(today, -MARK_COMMAND_MAX_DAYS_BACK);
    if (command.date > today || command.date < earliest) {
      return { ok: false, reason: "invalid_date" };
    }
    if (!isObligatoryPrayerId(command.prayerId)) {
      return { ok: false, reason: "invalid_prayer" };
    }
    prayerId = command.prayerId;
    date = command.date;
    if (date === today) {
      // A widget / Siri / watch "Mark Isha" between midnight and Fajr names
      // the Isha that is still running — last night's.
      date = prayerDayFor(prayerId, today, times, at);
      if (date === today && hasNotStarted(times, prayerId, at)) {
        return { ok: false, reason: "not_started" };
      }
    }
  } else {
    return { ok: false, reason: "invalid_prayer" };
  }

  const current = await dayState(date, prayerId);
  if (current.excused) {
    return { ok: false, reason: "excused" };
  }
  if (current.status === "completed") {
    return { ok: true, prayerId, date, alreadyCompleted: true };
  }

  await refreshedTracker.setPrayerStatusOnDate(date, prayerId, "completed");
  return { ok: true, prayerId, date, previous: current.status };
}
