import { ApiError, apiFetch } from "@munib-tracker/api-client";
import type {
  ContentReportDetail,
  ContentReportListResponse,
  ContentReportSummary,
  CreateContentReportPayload,
} from "@munib-tracker/shared/types/content-report";

import { apiAuthOptions } from "@/api/auth-options";
import { appendUploadFile } from "@/lib/attachments/multipart-file-part";

/** D84: the team's reply to a report (optional — older APIs don't send it). */
export type ContentReportReply = Pick<ContentReportSummary, "adminReply" | "repliedAt">;

/** A report in My reports — the summary, including the team's reply when there is one. */
export type MyContentReport = ContentReportSummary;

export type MyContentReportList = ContentReportListResponse;

export type ReportAttachmentInput = {
  uri: string;
  mimeType: string;
  filename: string;
};

export async function submitContentReport(
  accessToken: string,
  payload: CreateContentReportPayload,
  attachments: ReportAttachmentInput[] = [],
): Promise<ContentReportDetail> {
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));

  for (const attachment of attachments) {
    await appendUploadFile(form, "attachments", attachment);
  }

  return apiFetch<ContentReportDetail>(
    { url: "/content-reports", method: "POST", body: form },
    apiAuthOptions(accessToken),
  );
}

export async function listContentReports(
  accessToken: string,
  page = 1,
  limit = 20,
): Promise<MyContentReportList> {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  return apiFetch<MyContentReportList>(
    {
      url: `/content-reports?${query.toString()}`,
      method: "GET",
      headers: { Accept: "application/json" },
    },
    apiAuthOptions(accessToken),
  );
}

export async function getContentReport(
  accessToken: string,
  id: string,
): Promise<ContentReportDetail> {
  return apiFetch<ContentReportDetail>(
    {
      url: `/content-reports/${encodeURIComponent(id)}`,
      method: "GET",
      headers: { Accept: "application/json" },
    },
    apiAuthOptions(accessToken),
  );
}

export function isGuestReportError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 403 &&
    typeof error.body === "object" &&
    error.body !== null &&
    "code" in error.body &&
    (error.body as { code?: string }).code === "GUEST_NOT_ALLOWED"
  );
}

/**
 * True only for transport / connectivity failures.
 * HTTP 5xx must NOT queue — retrying the same payload on focus would resubmit forever.
 */
export function isOfflineReportError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof ApiError && error.status === 0) return true;
  return false;
}
