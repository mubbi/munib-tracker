export const dynamic = "force-dynamic";

import { CONTENT_REPORT_STATUSES } from "@munib-tracker/shared/types/content-report";
import { Flag } from "lucide-react";
import { notFound } from "next/navigation";
import { CannedReplyPicker } from "@/components/support/canned-reply-picker";
import { CopyButton } from "@/components/support/copy-button";
import { ReportReplyForm } from "@/components/support/report-reply-form";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DescriptionList } from "@/components/ui/description-list";
import { Select, Textarea } from "@/components/ui/input";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { SubmitButton } from "@/components/ui/submit-button";
import { withNoticeParam } from "@/lib/action-notices";
import { replyToContentReport, triageContentReport } from "@/lib/actions/reports";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { contentReportStatusVariant, humanizeEnum } from "@/lib/display";
import { runFormAction } from "@/lib/form-action";
import { canModerateReports, canViewUserData } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identityViewEvent } from "@/lib/pii-audit-core";
import { listCannedReplies } from "@/lib/queries/admin";
import { getContentReport, getNextOpenReportId, OPEN_REPORTS_FILTER } from "@/lib/queries/reports";
import { parseReportContent, senderLabel } from "@/lib/support-inbox";
import { formatBytes, formatDate, isTombstoneEmail, maskEmail } from "@/lib/utils";

type ReportDetailProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string; sent?: string; failed?: string }>;
};

function Multiline({ value }: { value: string | null | undefined }) {
  return value?.trim() ? <p className="whitespace-pre-wrap break-words">{value}</p> : "—";
}

export default async function ReportDetailPage({ params, searchParams }: ReportDetailProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/reports");
  const canTriage = canModerateReports(session.role);
  const showIdentity = canViewUserData(session.role);
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Canned replies only depend on the role — load them alongside the report.
  const [detail, canned] = await Promise.all([
    getContentReport(id),
    canTriage ? listCannedReplies() : Promise.resolve([]),
  ]);
  if (!detail) notFound();

  const { report, attachments } = detail;
  // Identifiers are only rendered for support / super_admin — only those views are audited.
  await auditPersonalDataAccess(
    session,
    identityViewEvent(session.role, {
      action: "view_content_report",
      targetType: "content_report",
      targetId: report.id,
    }),
  );
  // A closed account has no inbox left: no reply form, no "Message reporter" link.
  const reporterClosed = isTombstoneEmail(report.userEmail);
  const content = parseReportContent(report.content);
  const { snapshot } = content;
  const hasSnapshot = Object.values(snapshot).some(Boolean);
  const detailPath = `/reports/${report.id}`;

  return (
    <PageShell
      title={`Report ${report.id.slice(0, 8)}…`}
      moduleLabel="3"
      icon={<Flag className="h-5 w-5" />}
      description="Triage status, notes, and attachment evidence."
      actions={
        <AdminLink href={`/reports?status=${OPEN_REPORTS_FILTER}`} className="text-sm">
          ← Open reports
        </AdminLink>
      }
    >
      <ActionErrorAlert error={query.error} />
      <ActionNoticeAlert params={query} />
      <SectionCard title="Details">
        <DescriptionList
          items={[
            {
              term: "Status",
              description: (
                <Badge variant={contentReportStatusVariant(report.status)} dot>
                  {humanizeEnum(report.status)}
                </Badge>
              ),
            },
            { term: "Issue", description: humanizeEnum(report.issueType) },
            {
              term: "User",
              description: showIdentity ? (
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <AdminLink href={`/users/${report.userId}`} className="font-mono text-xs">
                    {senderLabel(report, maskEmail)}
                  </AdminLink>
                  <AdminLink href={`/reports?userId=${report.userId}`} className="text-xs">
                    All reports from this user →
                  </AdminLink>
                  {reporterClosed ? null : (
                    <AdminLink href={`/users/${report.userId}#message`} className="text-xs">
                      Message reporter →
                    </AdminLink>
                  )}
                </span>
              ) : (
                <span className="text-xs text-fg-faint">hidden</span>
              ),
            },
            { term: "Platform", description: report.platform ?? "—" },
            { term: "App version", description: report.appVersion ?? "—" },
            { term: "Created", description: formatDate(report.createdAt) },
            { term: "Updated", description: formatDate(report.updatedAt) },
            { term: "Resolved", description: formatDate(report.resolvedAt) },
            { term: "Description", description: <Multiline value={report.description} /> },
            {
              term: "Suggested correction",
              description: <Multiline value={report.suggestedCorrection} />,
            },
            { term: "User reference", description: <Multiline value={report.userReference} /> },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Reported content"
        description="What the reporter was looking at, as captured by the app."
      >
        <DescriptionList
          items={[
            { term: "Kind", description: content.kind ? humanizeEnum(content.kind) : "—" },
            {
              term: "Content id",
              description: (
                <span className="font-mono text-xs">
                  {content.contentId ?? "—"}
                  {content.parentId ? ` (in ${content.parentId})` : ""}
                </span>
              ),
            },
            {
              term: "Screen",
              description: <span className="font-mono text-xs">{content.route ?? "—"}</span>,
            },
            { term: "Locale", description: content.locale ?? "—" },
            ...(hasSnapshot
              ? [
                  { term: "Title", description: snapshot.title ?? "—" },
                  {
                    term: "Arabic",
                    description: snapshot.arabic ? (
                      <p dir="rtl" lang="ar" className="whitespace-pre-wrap text-lg/8">
                        {snapshot.arabic}
                      </p>
                    ) : (
                      "—"
                    ),
                  },
                  {
                    term: "Transliteration",
                    description: <Multiline value={snapshot.transliteration} />,
                  },
                  { term: "Translation", description: <Multiline value={snapshot.translation} /> },
                  { term: "Reference", description: snapshot.reference ?? "—" },
                ]
              : [{ term: "Snapshot", description: "No excerpt captured" }]),
          ]}
        />
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-fg-subtle">Raw JSON</summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-canvas-muted p-2 text-xs">
            {JSON.stringify(report.content, null, 2)}
          </pre>
        </details>
      </SectionCard>

      {canTriage ? (
        <SectionCard title="Triage">
          <form
            className="flex flex-col gap-3"
            action={async (formData) => {
              "use server";
              const goNext = formData.get("next") === "1";
              await runFormAction(
                detailPath,
                async () => {
                  await triageContentReport(await getActionContext(), {
                    id: report.id,
                    status: String(formData.get("status") ?? ""),
                    adminNotes: String(formData.get("adminNotes") ?? ""),
                  });
                  if (!goNext) return withNoticeParam(detailPath, "report_saved");
                  const nextId = await getNextOpenReportId(report.id);
                  return nextId
                    ? withNoticeParam(`/reports/${nextId}`, "report_saved")
                    : withNoticeParam(`/reports?status=${OPEN_REPORTS_FILTER}`, "queue_empty");
                },
                { success: (path) => path },
              );
            }}
          >
            {/* biome-ignore lint/a11y/noLabelWithoutControl: Select is a native <select> via component */}
            <label className="text-sm">
              Status
              <Select name="status" defaultValue={report.status} className="mt-1 w-full">
                {CONTENT_REPORT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {humanizeEnum(s)}
                  </option>
                ))}
              </Select>
            </label>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: Textarea is a native <textarea> via component */}
            <label className="text-sm">
              Admin notes
              <Textarea
                name="adminNotes"
                defaultValue={report.adminNotes ?? ""}
                rows={4}
                className="mt-1 w-full"
              />
            </label>
            <div className="flex flex-wrap justify-end gap-2">
              <SubmitButton variant="secondary" size="sm">
                Save
              </SubmitButton>
              <SubmitButton size="sm" name="next" value="1">
                Save &amp; next open
              </SubmitButton>
            </div>
          </form>
        </SectionCard>
      ) : null}

      {canTriage ? (
        <SectionCard
          title="Reply to reporter"
          description="Goes to the reporter's in-app inbox and opens My reports, where app builds from Dec 2026 also show it under the report. Admin notes above stay internal."
          action={
            report.repliedAt ? (
              <Badge variant="brand" dot>
                Replied {formatDate(report.repliedAt)}
              </Badge>
            ) : (
              <Badge variant="muted">No reply yet</Badge>
            )
          }
        >
          {report.adminReply ? (
            <div className="mb-4 rounded-lg border border-line bg-surface-muted/40 p-3">
              <p className="mb-1 text-xs font-medium text-fg-subtle">Current reply</p>
              <p className="whitespace-pre-wrap break-words text-sm text-fg">{report.adminReply}</p>
            </div>
          ) : null}
          {reporterClosed ? (
            <Alert variant="info">This reporter closed their account — no reply can be sent.</Alert>
          ) : (
            <ReportReplyForm
              existingReply={report.adminReply}
              pushDevices={Number(report.pushDevices ?? 0)}
              action={async (formData) => {
                "use server";
                await runFormAction(
                  detailPath,
                  async () =>
                    replyToContentReport(await getActionContext(), report.id, {
                      title: formData.get("title"),
                      reply: formData.get("reply"),
                      push: formData.get("push"),
                    }),
                  {
                    success: (result) =>
                      result.pushed
                        ? withNoticeParam(detailPath, "message_pushed", {
                            sent: result.sent,
                            failed: result.failed,
                          })
                        : withNoticeParam(detailPath, "report_reply_sent"),
                  },
                );
              }}
            />
          )}
        </SectionCard>
      ) : null}

      {canTriage ? <CannedReplyPicker replies={canned} tags={["reports", "report"]} /> : null}

      <SectionCard title="Attachments">
        <DataTable
          rows={attachments}
          rowKey={(a) => a.id}
          emptyMessage="No attachments"
          columns={[
            {
              key: "filename",
              header: "File",
              render: (a) => <span className="break-all">{a.filename}</span>,
            },
            { key: "mime", header: "Type", render: (a) => a.mimeType },
            { key: "size", header: "Size", render: (a) => formatBytes(a.sizeBytes) },
            {
              key: "path",
              header: "Storage path",
              render: (a) => (
                <span className="flex items-start gap-2">
                  <span className="break-all font-mono text-xs">{a.storagePath}</span>
                  <CopyButton text={a.storagePath} />
                </span>
              ),
            },
            { key: "created", header: "Created", render: (a) => formatDate(a.createdAt) },
          ]}
        />
        <p className="mt-2 text-xs text-fg-muted">
          Attachment bytes are stored via Cloudinary or disk on the API. Open storage paths from the
          API host or Cloudinary console when investigating evidence.
        </p>
      </SectionCard>
    </PageShell>
  );
}
