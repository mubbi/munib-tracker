import "server-only";
import type { ScheduledWallClock } from "@munib-tracker/shared/admin-broadcasts";

/**
 * Zone maths for per-user local-time (`user_local`) broadcasts.
 *
 * Why not `isUserLocalWallClockDue` from shared: that is a symmetric
 * "|local − target| ≤ window" test. For delivery we need "the first instant the
 * user's clock reaches the scheduled time": a time inside a spring-forward gap
 * (e.g. 02:30 on the night clocks jump 02:00 → 03:00) is never within a short
 * window of any real local time, so it would be skipped, and in the repeated
 * fall-back hour the symmetric test matches twice. {@link zoneDueInstant}
 * resolves both to exactly one UTC instant.
 */

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;

/** Zone used when a user has no reported zone (older app builds) or an unknown one. */
export const FALLBACK_TIME_ZONE = "UTC";

/** Wall clock read as UTC, in minutes since the epoch (comparable across days). */
export function wallClockEpochMinutes(wall: ScheduledWallClock): number {
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) / MINUTE_MS;
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(timeZone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(timeZone)) {
    try {
      formatters.set(
        timeZone,
        new Intl.DateTimeFormat("en-US", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          // `h23`: midnight is 00, never the 24 some engines emit with hour12:false.
          hourCycle: "h23",
        }),
      );
    } catch {
      formatters.set(timeZone, null);
    }
  }
  return formatters.get(timeZone) ?? null;
}

/** True for an IANA zone name this runtime knows. */
export function isKnownTimeZone(timeZone: string | null | undefined): timeZone is string {
  return typeof timeZone === "string" && timeZone.length > 0 && formatterFor(timeZone) !== null;
}

/** `timeZone` when known, else {@link FALLBACK_TIME_ZONE}. */
export function effectiveTimeZone(timeZone: string | null | undefined): string {
  return isKnownTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;
}

/** Local wall clock of `epochMinute` in `timeZone`, as epoch minutes read as UTC. */
function localEpochMinutes(timeZone: string, epochMinute: number): number {
  const formatter = formatterFor(timeZone) ?? formatterFor(FALLBACK_TIME_ZONE);
  if (!formatter) return epochMinute;
  const parts = formatter.formatToParts(new Date(epochMinute * MINUTE_MS));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? Number.NaN);
  const local = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
  );
  return local / MINUTE_MS;
}

/** UTC offset (minutes) of `timeZone` at `epochMinute`. */
function offsetMinutes(timeZone: string, epochMinute: number): number {
  return localEpochMinutes(timeZone, epochMinute) - epochMinute;
}

/**
 * The first UTC instant at which the local clock in `timeZone` shows `wall` or
 * later — when a user in that zone becomes due.
 *
 * - Normal day: the instant whose local time is exactly `wall`.
 * - Fall-back (the local time occurs twice): the FIRST occurrence; the repeat
 *   hour never makes the user due a second time.
 * - Spring-forward (the local time doesn't exist): the transition instant, i.e.
 *   the first moment the clock is past `wall` (02:30 in a 02:00→03:00 gap → 03:00).
 *
 * Unknown zones are treated as UTC.
 */
export function zoneDueInstant(wall: ScheduledWallClock, timeZone: string): Date {
  const zone = effectiveTimeZone(timeZone);
  const target = wallClockEpochMinutes(wall);
  // Offsets either side of any DST transition near the target (transitions are
  // months apart, so ±14 h sees at most one).
  const offsets = new Set([
    offsetMinutes(zone, target - 14 * HOUR_MINUTES),
    offsetMinutes(zone, target),
    offsetMinutes(zone, target + 14 * HOUR_MINUTES),
  ]);
  const candidates = [...offsets].map((offset) => target - offset).sort((a, b) => a - b);

  const exact = candidates.find((c) => localEpochMinutes(zone, c) === target);
  if (exact !== undefined) return new Date(exact * MINUTE_MS);

  // Gap: no instant shows `wall`. Binary-search the first minute at or past it,
  // between a candidate still before it and one already past it.
  let lo = candidates[0] ?? target;
  let hi = candidates[candidates.length - 1] ?? target;
  if (localEpochMinutes(zone, hi) < target || localEpochMinutes(zone, lo) >= target) {
    return new Date(hi * MINUTE_MS);
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (localEpochMinutes(zone, mid) >= target) hi = mid;
    else lo = mid;
  }
  return new Date(hi * MINUTE_MS);
}

/**
 * How long after a zone becomes due its users can still be delivered. Wider than
 * the 15-minute cron cadence so one skipped or slow run doesn't drop a zone;
 * users not reached inside it are skipped (never sent hours late).
 */
export const USER_LOCAL_DELIVERY_WINDOW_MINUTES = 60;

export type ZonePhase = "before" | "due" | "closed";

/** Whether users in `timeZone` are due at `now` for a broadcast scheduled at `wall`. */
export function zonePhase(
  wall: ScheduledWallClock,
  timeZone: string,
  now: Date,
  windowMinutes: number = USER_LOCAL_DELIVERY_WINDOW_MINUTES,
): ZonePhase {
  const due = zoneDueInstant(wall, timeZone).getTime();
  if (now.getTime() < due) return "before";
  if (now.getTime() > due + windowMinutes * MINUTE_MS) return "closed";
  return "due";
}

/** Real-world UTC offset range: UTC−12 … UTC+14 (minutes). */
export const UTC_OFFSET_RANGE_MINUTES = { min: -12 * 60, max: 14 * 60 } as const;

/**
 * Earliest instant any zone reaches `wall` (UTC+14) and the instant the last
 * zone's delivery window closes (UTC−12 + window): ~26 h + window in total.
 */
export function userLocalBroadcastSpan(
  wall: ScheduledWallClock,
  windowMinutes: number = USER_LOCAL_DELIVERY_WINDOW_MINUTES,
): { opensAt: Date; closesAt: Date } {
  const target = wallClockEpochMinutes(wall);
  return {
    opensAt: new Date((target - UTC_OFFSET_RANGE_MINUTES.max) * MINUTE_MS),
    closesAt: new Date((target - UTC_OFFSET_RANGE_MINUTES.min + windowMinutes) * MINUTE_MS),
  };
}

/** A fixed-UTC time this far in the past still counts as "now" (minute-precision pickers). */
export const SCHEDULE_PAST_GRACE_MINUTES = 5;

/**
 * True when a scheduled broadcast could no longer go out as scheduled:
 * - `fixed_utc` earlier than now (minus {@link SCHEDULE_PAST_GRACE_MINUTES}) — the
 *   next cron would send it straight away, not at the time the sender picked;
 * - `user_local` whose last zone's delivery window has already closed — it would
 *   complete with zero deliveries.
 * A `user_local` time that has passed only in some zones is allowed (those zones
 * are skipped and the completion note says so).
 */
export function isScheduleInPast(
  schedule: {
    scheduleMode: string;
    scheduledAt: Date | null;
    scheduledWallClock: ScheduledWallClock | null;
  },
  now: Date,
): boolean {
  if (schedule.scheduleMode === "fixed_utc") {
    if (!schedule.scheduledAt) return false;
    return schedule.scheduledAt.getTime() < now.getTime() - SCHEDULE_PAST_GRACE_MINUTES * MINUTE_MS;
  }
  if (schedule.scheduleMode === "user_local") {
    if (!schedule.scheduledWallClock) return false;
    return userLocalBroadcastSpan(schedule.scheduledWallClock).closesAt.getTime() <= now.getTime();
  }
  return false;
}
