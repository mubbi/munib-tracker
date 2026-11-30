import { getLocalDateString } from "@munib-tracker/shared/utils";

import { SNOOZE_ID_PREFIX } from "@/lib/notifications/reminder-actions";

/**
 * Keys for one *delivery* of a local reminder. A reminder's identifier is not
 * unique per delivery: DAILY reminders (`morningZikr`, `qaza`, …) reuse one
 * identifier every day, and re-snoozing a Salah reuses `snooze:<reminderId>`.
 * Deduping taps or inbox rows by the bare identifier therefore drops every
 * delivery after the first (MOB-Q-9).
 */

/** Below this a timestamp is in seconds (iOS `UNNotification.date`), not ms (Android). */
const SECONDS_TIMESTAMP_LIMIT = 100_000_000_000;

/** A `YYYY-MM-DD` day in the identifier means it is already unique per day. */
const DATED_ID = /\d{4}-\d{2}-\d{2}/;

/**
 * `Notification.date` in epoch ms. expo-notifications reports seconds on iOS and
 * ms on Android; anything unusable falls back to `fallbackMs`.
 */
export function notificationDateMs(date: unknown, fallbackMs = Date.now()): number {
  if (typeof date !== "number" || !Number.isFinite(date) || date <= 0) return fallbackMs;
  return date < SECONDS_TIMESTAMP_LIMIT ? Math.round(date * 1000) : Math.round(date);
}

/** Dedupe key for a tap on one delivery (a replayed cold-start response has the same one). */
export function notificationDeliveryKey(identifier: string, date: unknown): string {
  return `${identifier}@${notificationDateMs(date, 0)}`;
}

/**
 * In-app inbox row id for one delivery. The same delivery reported twice keeps
 * one row; the next day's delivery of a DAILY reminder gets its own row. Daily
 * ids gain the device-local day (`os-morningZikr:2026-11-30`, the form
 * `notification-visuals` already parses); dated ids stay as they are; snoozes
 * (one id per Salah, re-snoozable) gain the delivery instant.
 */
export function reminderInboxId(
  prefix: "os" | "web",
  identifier: string,
  deliveredAtMs: number,
): string {
  if (identifier.startsWith(SNOOZE_ID_PREFIX)) return `${prefix}-${identifier}@${deliveredAtMs}`;
  if (DATED_ID.test(identifier)) return `${prefix}-${identifier}`;
  return `${prefix}-${identifier}:${getLocalDateString(new Date(deliveredAtMs))}`;
}

/** Insertion-ordered set that forgets its oldest keys past `max` entries. */
export type BoundedKeySet = {
  /** Records `key`; false when it was already recorded. */
  add: (key: string) => boolean;
  has: (key: string) => boolean;
  readonly size: number;
};

export const DEFAULT_SEEN_DELIVERY_LIMIT = 64;

export function createBoundedKeySet(max = DEFAULT_SEEN_DELIVERY_LIMIT): BoundedKeySet {
  const keys = new Set<string>();
  return {
    add(key) {
      if (keys.has(key)) return false;
      keys.add(key);
      while (keys.size > max) {
        const oldest = keys.values().next().value;
        if (oldest === undefined) break;
        keys.delete(oldest);
      }
      return true;
    },
    has: (key) => keys.has(key),
    get size() {
      return keys.size;
    },
  };
}
