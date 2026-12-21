import type { ContentReportReply } from "@/lib/content-report-api";

/**
 * D84: the team's reply to show on My reports, or null (missing, or blank /
 * whitespace only). Kept apart from `content-report-api` so screens and tests
 * that mock the API module still get the real helper.
 */
export function reportReplyText(report: ContentReportReply): string | null {
  const text = report.adminReply?.trim();
  return text ? text : null;
}
