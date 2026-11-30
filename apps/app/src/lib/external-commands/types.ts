import type { ObligatoryPrayer, PrayerStatus } from "@munib-tracker/shared/types";

/**
 * Stable command ids written by native surfaces (Siri, watch, wear, assistant).
 *
 * `enqueuedAt` (epoch ms) is stamped by the native queue when the command is
 * written (`ExternalCommandQueue` on iOS and Android), so a mark drained hours
 * later is judged as of the tap. Absent on items queued by older native builds:
 * the handler then judges them at drain time, as before.
 */
export type ExternalCommand =
  | { type: "mark-current-obligatory"; source?: ExternalCommandSource; enqueuedAt?: number }
  | {
      type: "mark-prayer";
      prayerId: ObligatoryPrayer;
      date: string;
      source?: ExternalCommandSource;
      enqueuedAt?: number;
    }
  | { type: "open-route"; href: string; source?: ExternalCommandSource; enqueuedAt?: number };

export type ExternalCommandSource =
  | "siri"
  | "assistant"
  | "watch"
  | "wear"
  | "deeplink"
  | "widget"
  | "notification"
  | "live_activity"
  | "ongoing"
  /** App-icon quick action (`use-app-quick-actions.ts`), delivered by the OS, not a URL. */
  | "quick_action"
  /**
   * Android static launcher shortcut "Mark Salah": the non-exported
   * `MarkCurrentShortcutActivity` writes the queue (untested on device).
   */
  | "launcher_shortcut"
  /** Salah focus lock "I've prayed" — iOS shield action / Android overlay (untested on device). */
  | "focus_lock"
  | "unknown";

export type CommandFailureReason =
  | "locked"
  | "not_ready"
  | "excused"
  | "no_location"
  | "already_done"
  | "none_pending"
  | "invalid_prayer"
  | "invalid_date"
  /** A named Salah whose Adhan has not begun yet today. */
  | "not_started";

export type CommandResult =
  | {
      ok: true;
      prayerId: ObligatoryPrayer;
      /**
       * The prayer day that was marked (YYYY-MM-DD). Yesterday for last night's
       * Isha marked after midnight, or a reminder drained the next morning.
       */
      date: string;
      alreadyCompleted?: boolean;
      /** Status before this mark (absent when it was already completed) — for Undo. */
      previous?: PrayerStatus;
    }
  | { ok: false; reason: CommandFailureReason };

/** `Omit` that keeps the command union apart (a plain `Omit` would merge its members). */
type WithoutEnqueuedAt<T> = T extends unknown ? Omit<T, "enqueuedAt"> : never;

/** JS-side queue entry: here `enqueuedAt` is an ISO string, not the native epoch ms. */
export type QueuedCommand = WithoutEnqueuedAt<ExternalCommand> & {
  id: string;
  enqueuedAt: string;
};
