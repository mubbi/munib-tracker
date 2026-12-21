import {
  APP_FEEDBACK_STATUSES,
  type AppFeedbackStatus,
  isAppFeedbackStatus,
} from "@munib-tracker/shared/admin-ops";

/**
 * Feedback triage (DECISIONS D83): status workflow on `app_feedback`. Pure —
 * shared by the page, the actions and the attention badge. No DB imports.
 */

export { APP_FEEDBACK_STATUSES, type AppFeedbackStatus, isAppFeedbackStatus };

export const FEEDBACK_STATUS_LABELS: Record<AppFeedbackStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  actioned: "Actioned",
  archived: "Archived",
};

export function feedbackStatusVariant(
  status: string,
): "info" | "muted" | "brand" | "warning" | "default" {
  switch (status) {
    case "new":
      return "info";
    case "reviewed":
      return "default";
    case "actioned":
      return "brand";
    case "archived":
      return "muted";
    default:
      return "warning";
  }
}

/** `?status=` on `/feedback`: a known status, or undefined for "All". */
export function parseFeedbackStatusFilter(raw: string | undefined): AppFeedbackStatus | undefined {
  const value = raw?.trim();
  return value && isAppFeedbackStatus(value) ? value : undefined;
}

/** Attention badge: `new` feedback rated at most this… */
export const FEEDBACK_ATTENTION_MAX_RATING = 2;
/** …submitted within this many days (older rows never flood the badge). */
export const FEEDBACK_ATTENTION_DAYS = 30;

export function feedbackAttentionSince(now: Date): Date {
  return new Date(now.getTime() - FEEDBACK_ATTENTION_DAYS * 86_400_000);
}

/** Most rows one bulk "mark reviewed" touches (oldest first). */
export const FEEDBACK_BULK_MAX = 200;
