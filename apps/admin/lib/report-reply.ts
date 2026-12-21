import { ADMIN_BROADCAST_TITLE_MAX } from "@munib-tracker/shared/admin-broadcasts";
import { USER_MESSAGE_KIND } from "./user-messaging";

/**
 * Reply to a content report (DECISIONS D84). The reply is stored on the report
 * (`adminReply` / `repliedAt`, returned by the API on My reports) and delivered
 * as an inbox row that opens My reports. Pure — no DB.
 */

export const REPORT_REPLY_MAX = 1000;
export const REPORT_REPLY_TITLE_DEFAULT = "Reply to your content report";
export const REPORT_REPLY_TITLE_MAX = ADMIN_BROADCAST_TITLE_MAX;
/** Inbox kind: a system notice, like "Message this user". */
export const REPORT_REPLY_KIND = USER_MESSAGE_KIND;
export const REPORT_REPLY_SCREEN = "/settings/my-reports";
const DEDUPE_PREFIX = "admin:report-reply:";

export type ReportReplyInput = { title: string; reply: string; push: boolean };
export type ParsedReportReply = { ok: true; value: ReportReplyInput } | { ok: false };

function text(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
}

/** Validate the reply form. Out-of-bounds input is rejected, never truncated. */
export function parseReportReply(raw: {
  title?: unknown;
  reply?: unknown;
  push?: unknown;
}): ParsedReportReply {
  const title = text(raw.title) || REPORT_REPLY_TITLE_DEFAULT;
  const reply = text(raw.reply);
  if (title.length > REPORT_REPLY_TITLE_MAX) return { ok: false };
  if (!reply || reply.length > REPORT_REPLY_MAX) return { ok: false };
  return {
    ok: true,
    value: { title, reply, push: raw.push === true || raw.push === "on" || raw.push === "1" },
  };
}

/** `routeData` for the inbox row: opens My reports, tagged with the report it answers. */
export function reportReplyRouteData(reportId: string) {
  return { href: REPORT_REPLY_SCREEN, source: "report_reply", reportId };
}

/** One inbox row per send (a re-sent, edited reply is a new message). */
export function reportReplyDedupeKey(reportId: string, sendId: string): string {
  return `${DEDUPE_PREFIX}${reportId}:${sendId}`;
}
