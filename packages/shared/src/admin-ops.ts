/**
 * Contracts shared by the API's background jobs and the admin console that
 * reports on them (DECISIONS D81–D86).
 */

// ── Feedback triage (D83) ────────────────────────────────────────────────────

export const APP_FEEDBACK_STATUSES = ["new", "reviewed", "actioned", "archived"] as const;
export type AppFeedbackStatus = (typeof APP_FEEDBACK_STATUSES)[number];

export function isAppFeedbackStatus(value: unknown): value is AppFeedbackStatus {
  return typeof value === "string" && (APP_FEEDBACK_STATUSES as readonly string[]).includes(value);
}

// ── In-app inbox retention (D81) ─────────────────────────────────────────────

/** Read inbox rows are deleted this many days after they were created. */
export const INBOX_READ_RETENTION_DAYS = 90;
/** Every inbox row (read or not) is deleted this many days after it was created. */
export const INBOX_UNREAD_RETENTION_DAYS = 180;
/** `cron_runs` rows (admin + API) older than this are pruned by the inbox sweep. */
export const CRON_RUN_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Cut-offs for an inbox sweep at `now`: read rows before `readBefore`, all rows before `allBefore`. */
export function inboxRetentionCutoffs(now: Date): { readBefore: Date; allBefore: Date } {
  return {
    readBefore: new Date(now.getTime() - INBOX_READ_RETENTION_DAYS * DAY_MS),
    allBefore: new Date(now.getTime() - INBOX_UNREAD_RETENTION_DAYS * DAY_MS),
  };
}

// ── API cron run log (D86) ───────────────────────────────────────────────────

/**
 * `cron_runs.bucket_id` values written by the API. Ticks are the two cron
 * endpoints; the sub-jobs run inside the surface-push tick (each throttled, so
 * they are logged only on the ticks where they actually run).
 * `staleAfterMinutes` is when admin warns the job has stopped running.
 */
export const API_CRON_JOBS = {
  "api:surface-push-dispatch": { label: "Surface push dispatch (tick)", staleAfterMinutes: 30 },
  "api:live-activity-dispatch": { label: "Live Activity dispatch (tick)", staleAfterMinutes: 30 },
  "api:guest-retention": { label: "Unverified guest cleanup", staleAfterMinutes: 180 },
  "api:circle-retention": { label: "Circles retention sweep", staleAfterMinutes: 180 },
  "api:family-digest": { label: "Family digest pass (every 15 min)", staleAfterMinutes: 60 },
  "api:inbox-retention": { label: "Inbox + cron log cleanup", staleAfterMinutes: 180 },
} as const satisfies Record<string, { label: string; staleAfterMinutes: number }>;

export type ApiCronJobId = keyof typeof API_CRON_JOBS;
export const API_CRON_JOB_IDS = Object.keys(API_CRON_JOBS) as ApiCronJobId[];

/** Longest error text stored in `cron_runs.error_message`. */
export const CRON_RUN_ERROR_MAX_LENGTH = 500;
