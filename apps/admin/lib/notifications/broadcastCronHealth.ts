/**
 * Is the `process-broadcasts` cron actually running? Scheduled sends (fixed UTC,
 * each user's local time) and stuck immediate sends depend on it, so the
 * wizard and the Notifications overview warn when it isn't. Pure for tests.
 */

/** The external scheduler hits every 15 minutes; two missed runs means it's stale. */
export const BROADCAST_CRON_STALE_AFTER_MS = 35 * 60_000;

export type BroadcastCronHealthInput = {
  disabled: boolean;
  secretConfigured: boolean;
  lastRun: { startedAt: Date; status: string } | null;
  now?: Date;
};

export type BroadcastCronHealth = {
  state: "ok" | "disabled" | "unconfigured" | "never_ran" | "stale" | "failing";
  /** Admin-facing summary (null when healthy). */
  problem: string | null;
};

export function broadcastCronHealth(input: BroadcastCronHealthInput): BroadcastCronHealth {
  const now = input.now ?? new Date();
  if (input.disabled) {
    return {
      state: "disabled",
      problem: "The broadcast cron is disabled (CRON_DISABLED) — scheduled sends won't go out.",
    };
  }
  if (!input.secretConfigured) {
    return {
      state: "unconfigured",
      problem:
        "ADMIN_CRON_SECRET is not set, so the external scheduler can't call the broadcast cron — scheduled sends won't go out.",
    };
  }
  if (!input.lastRun) {
    return {
      state: "never_ran",
      problem: "The broadcast cron has never run — check the external scheduler (cron-job.org).",
    };
  }
  if (now.getTime() - input.lastRun.startedAt.getTime() > BROADCAST_CRON_STALE_AFTER_MS) {
    return {
      state: "stale",
      problem:
        "The broadcast cron hasn't run in over 30 minutes — check the external scheduler before relying on a scheduled send.",
    };
  }
  if (input.lastRun.status !== "ok") {
    return {
      state: "failing",
      problem:
        "The last broadcast cron run failed — see Recent cron runs on the Notifications overview.",
    };
  }
  return { state: "ok", problem: null };
}
