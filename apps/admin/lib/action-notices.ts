/**
 * Success notices for inline `<form action>` closures — the counterpart of the
 * `?error=<code>` flow in `action-errors.ts`.
 *
 * After a successful write the action redirects with `?done=<code>` (plus, for a
 * few codes, numeric counters), and the page renders `<ActionNoticeAlert>`.
 * Only fixed messages render: an unknown code shows nothing, and counters are
 * parsed as non-negative integers — free text from the URL is never echoed.
 *
 * Dependency-free so client components and pure helpers can import it.
 */

export const ACTION_NOTICE_MESSAGES = {
  saved: "Changes saved.",
  report_saved: "Report updated.",
  message_saved: "Message updated.",
  reply_saved: "Canned reply saved.",
  reply_deleted: "Canned reply deleted.",
  session_revoked: "Session revoked — that device is signed out.",
  sessions_revoked: "All sessions revoked — every device is signed out.",
  tokens_cleared: "Push tokens cleared.",
  notifications_read: "Inbox notifications marked as read.",
  media_deleted: "Media file deleted.",
  version_saved: "Version policy saved.",
  version_deleted: "Version policy deleted — those installs get no update prompt.",
  admin_created: "Admin provisioned.",
  admin_updated: "Admin updated.",
  admin_session_revoked: "Admin session revoked.",
  queue_empty: "Saved — nothing else is waiting in this queue.",
  message_sent: "Message added to this user's in-app inbox.",
  feedback_saved: "Feedback updated.",
  report_reply_sent: "Reply saved and added to the reporter's in-app inbox.",
  switch_saved: "Kill switch saved — apps pick it up within about a minute.",
  banner_saved: "Banner published — apps pick it up within about a minute.",
  banner_cleared: "Banner removed.",
  model_sources_saved:
    "Download sources saved — apps try them first within about a minute (bytes are still checked).",
} as const;

/** Codes whose banner is built from the `sent` / `failed` counters. */
const COUNTER_NOTICE_CODES = [
  "test_push",
  "message_pushed",
  "reports_bulk_updated",
  "feedback_bulk_updated",
] as const;

export type ActionNoticeCode =
  keyof typeof ACTION_NOTICE_MESSAGES | (typeof COUNTER_NOTICE_CODES)[number];

export function isActionNoticeCode(value: string): value is ActionNoticeCode {
  return (
    (COUNTER_NOTICE_CODES as readonly string[]).includes(value) ||
    Object.hasOwn(ACTION_NOTICE_MESSAGES, value)
  );
}

type NoticeCounts = { sent?: number; failed?: number };

/**
 * `path` with `?done=<code>` (and optional counters), dropping any `error` /
 * previous notice so a stale banner never survives a later success.
 */
export function withNoticeParam(path: string, code: ActionNoticeCode, counts?: NoticeCounts) {
  const [base, query = ""] = path.split("?", 2);
  const params = new URLSearchParams(query);
  for (const key of ["error", "done", "sent", "failed"]) params.delete(key);
  params.set("done", code);
  if (counts?.sent != null) params.set("sent", String(Math.max(0, Math.trunc(counts.sent))));
  if (counts?.failed != null) params.set("failed", String(Math.max(0, Math.trunc(counts.failed))));
  return `${base}?${params.toString()}`;
}

function first(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

function parseCount(raw: string | string[] | undefined): number | null {
  const value = first(raw);
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  return Number(value);
}

export type ResolvedActionNotice = { message: string; tone: "success" | "warning" };

/** Fixed message for `?done=` (or null). Test-push results carry their counters. */
export function resolveActionNotice(params: {
  done?: string | string[];
  sent?: string | string[];
  failed?: string | string[];
}): ResolvedActionNotice | null {
  const code = first(params.done);
  if (!code || !isActionNoticeCode(code)) return null;
  if (code === "test_push") {
    const sent = parseCount(params.sent) ?? 0;
    const failed = parseCount(params.failed) ?? 0;
    if (sent === 0 && failed === 0) {
      return { message: "Test push not sent — this user has no push tokens.", tone: "warning" };
    }
    const plural = (n: number) => (n === 1 ? "device" : "devices");
    const message =
      failed > 0
        ? `Test push sent to ${sent} ${plural(sent)}; ${failed} ${plural(failed)} failed.`
        : `Test push sent to ${sent} ${plural(sent)}.`;
    return { message, tone: failed > 0 ? "warning" : "success" };
  }
  if (code === "message_pushed") {
    const sent = parseCount(params.sent) ?? 0;
    const failed = parseCount(params.failed) ?? 0;
    const plural = (n: number) => (n === 1 ? "device" : "devices");
    if (sent === 0 && failed === 0) {
      return {
        message: "Message added to the in-app inbox. No push sent — this user has no push tokens.",
        tone: "warning",
      };
    }
    const pushed =
      failed > 0
        ? `pushed to ${sent} ${plural(sent)}; ${failed} ${plural(failed)} failed`
        : `pushed to ${sent} ${plural(sent)}`;
    return {
      message: `Message added to the in-app inbox and ${pushed}.`,
      tone: failed > 0 || sent === 0 ? "warning" : "success",
    };
  }
  if (code === "reports_bulk_updated") {
    // `sent` carries the number of reports changed (numbers only, never text).
    const updated = parseCount(params.sent) ?? 0;
    return {
      message: `${updated} ${updated === 1 ? "report" : "reports"} updated.`,
      tone: updated > 0 ? "success" : "warning",
    };
  }
  if (code === "feedback_bulk_updated") {
    const updated = parseCount(params.sent) ?? 0;
    return {
      message:
        updated > 0
          ? `${updated} feedback ${updated === 1 ? "entry" : "entries"} marked reviewed.`
          : "Nothing changed — the selected feedback was already triaged.",
      tone: updated > 0 ? "success" : "warning",
    };
  }
  return { message: ACTION_NOTICE_MESSAGES[code], tone: "success" };
}
