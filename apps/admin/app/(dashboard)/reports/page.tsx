export const dynamic = "force-dynamic";

import {
  CONTENT_REPORT_ISSUE_TYPES,
  CONTENT_REPORT_STATUSES,
} from "@munib-tracker/shared/types/content-report";
import { Flag } from "lucide-react";
import { BulkTriageForm } from "@/components/support/reports-bulk-triage";
import { ReportsHotspots, ReportsInsights } from "@/components/support/reports-insights";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { DataTable, PageShell } from "@/components/ui/shell";
import { TabNav } from "@/components/ui/tab-nav";
import { withNoticeParam } from "@/lib/action-notices";
import { bulkTriageContentReports } from "@/lib/actions/reports";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { contentReportStatusVariant, humanizeEnum } from "@/lib/display";
import {
  cleanParam,
  filterParamsForPagination,
  hasActiveFilters,
  parseDateRangeParams,
} from "@/lib/filters";
import { runFormAction } from "@/lib/form-action";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { canModerateReports, canViewUserData } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identitySearchEvent } from "@/lib/pii-audit-core";
import {
  countContentReports,
  getContentReportStatusCounts,
  getReportInsights,
  listContentReports,
  listReportHotspots,
  OPEN_REPORT_STATUSES,
  OPEN_REPORTS_FILTER,
} from "@/lib/queries/reports";
import { isUuid } from "@/lib/query-conditions";
import { formatContentKey, parseContentKey, REPORT_CONTENT_PARAM } from "@/lib/report-insights";
import {
  hrefWithParams,
  reportContentLabel,
  senderLabel,
  statusTabs,
  sumStatusCounts,
  truncateText,
} from "@/lib/support-inbox";
import { formatDate, formatNumber, maskEmail } from "@/lib/utils";

type ReportsPageProps = {
  searchParams: Promise<{
    q?: string;
    page?: string;
    period?: string;
    from?: string;
    to?: string;
    status?: string;
    issueType?: string;
    userId?: string;
    /** `<kind>:<contentId>` — one piece of content (hotspot drill-down). */
    content?: string;
    done?: string;
    sent?: string;
    failed?: string;
    error?: string;
  }>;
};

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/reports");
  const showIdentity = canViewUserData(session.role);
  const params = await searchParams;
  const q = cleanParam(params.q);
  const page = parsePage(params.page);
  const { from, to, preset } = parseDateRangeParams(params);
  const status = cleanParam(params.status);
  const issueType = cleanParam(params.issueType);
  // Per-user drill-down (from user detail) is identity data: support / super_admin only.
  const rawUserId = cleanParam(params.userId);
  const userId = showIdentity && rawUserId && isUuid(rawUserId) ? rawUserId : undefined;
  // Malformed `?content=` is ignored rather than matching nothing.
  const contentFilter = parseContentKey(cleanParam(params.content));
  const contentKey = contentFilter
    ? formatContentKey(contentFilter.kind, contentFilter.contentId)
    : undefined;
  const filterActive = hasActiveFilters(params.period, params.from, params.to, params.issueType);
  const canModerate = canModerateReports(session.role);

  const filters = {
    q,
    from,
    to,
    status,
    issueType,
    userId,
    contentKey,
    includeUserIdentity: showIdentity,
  };
  const [rows, total, statusCounts, insights, hotspots] = await Promise.all([
    listContentReports(PAGE_SIZE + 1, pageOffset(page), filters),
    countContentReports(filters),
    getContentReportStatusCounts(filters),
    getReportInsights(filters),
    contentKey ? Promise.resolve([]) : listReportHotspots(filters),
  ]);
  const { rows: reports, hasNext } = takePage(rows, PAGE_SIZE);
  // Only roles whose search matches reporter email run an identity search.
  await auditPersonalDataAccess(
    session,
    identitySearchEvent(session.role, {
      module: "reports",
      query: q,
      resultCount: reports.length,
      hasMore: hasNext,
    }),
  );

  const period = preset ?? cleanParam(params.period);
  const keep = {
    q,
    period,
    from: cleanParam(params.from),
    to: cleanParam(params.to),
    status,
    issueType,
    userId,
    [REPORT_CONTENT_PARAM]: contentKey,
  };
  const currentPath = hrefWithParams("/reports", keep);
  const bulkAction = canModerate
    ? async (formData: FormData) => {
        "use server";
        await runFormAction(
          currentPath,
          async () =>
            bulkTriageContentReports(await getActionContext(), {
              contentKey: String(formData.get("contentKey") ?? ""),
              status: String(formData.get("status") ?? ""),
              note: String(formData.get("note") ?? ""),
            }),
          {
            success: ({ updated }) =>
              withNoticeParam(currentPath, "reports_bulk_updated", { sent: updated }),
          },
        );
      }
    : undefined;
  const openForContent = sumStatusCounts(statusCounts, OPEN_REPORT_STATUSES);
  const countFor = (s: string) => sumStatusCounts(statusCounts, [s]);
  const tabs = statusTabs(
    "/reports",
    [
      {
        id: OPEN_REPORTS_FILTER,
        label: "Open",
        count: sumStatusCounts(statusCounts, OPEN_REPORT_STATUSES),
      },
      { id: "", label: "All", count: sumStatusCounts(statusCounts) },
      ...CONTENT_REPORT_STATUSES.map((s) => ({
        id: s,
        label: humanizeEnum(s),
        count: countFor(s),
      })),
    ],
    keep,
  );

  return (
    <PageShell
      title="Content reports"
      moduleLabel="3"
      icon={<Flag className="h-5 w-5" />}
      description={`User-submitted content issues with attachments. ${formatNumber(total)} matching.`}
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      <TabNav tabs={tabs} activeId={status ?? ""} />

      {contentFilter && contentKey ? (
        <Alert variant="info" title="Reports about one piece of content">
          <span className="font-mono text-xs">{contentKey}</span> · {formatNumber(openForContent)}{" "}
          open.{" "}
          <AdminLink
            href={hrefWithParams("/reports", { ...keep, [REPORT_CONTENT_PARAM]: undefined })}
          >
            Show all content
          </AdminLink>
          {bulkAction && openForContent > 0 ? (
            <div className="mt-3">
              <BulkTriageForm
                action={bulkAction}
                contentKey={contentKey}
                contentLabel={contentKey}
                openCount={openForContent}
              />
            </div>
          ) : null}
        </Alert>
      ) : null}

      <ReportsInsights
        insights={insights}
        filtered={filterActive || Boolean(q || status || userId || contentKey)}
      />
      <ReportsHotspots hotspots={hotspots} keep={keep} bulkAction={bulkAction} />

      {userId ? (
        <Alert variant="info">
          Showing reports from user{" "}
          <AdminLink href={`/users/${userId}`} className="font-mono text-xs">
            {userId.slice(0, 8)}…
          </AdminLink>
          .{" "}
          <AdminLink href={hrefWithParams("/reports", { ...keep, userId: undefined })}>
            Show all users
          </AdminLink>
        </Alert>
      ) : null}

      <SearchForm
        action="/reports"
        defaultValue={q ?? ""}
        placeholder={showIdentity ? "Description, email, report id…" : "Description, report id…"}
        hidden={keep}
      />
      <FilterBar
        action="/reports"
        active={filterActive}
        applyLabel="Apply"
        hidden={{ q, status, userId, [REPORT_CONTENT_PARAM]: contentKey }}
        clearHref={hrefWithParams("/reports", {
          q,
          status,
          userId,
          [REPORT_CONTENT_PARAM]: contentKey,
        })}
      >
        <DateRangeFields period={period} from={params.from} to={params.to} />
        <FilterField label="Issue">
          <Select name="issueType" defaultValue={issueType ?? ""} className={FILTER_CONTROL_CLASS}>
            <option value="">Any issue</option>
            {CONTENT_REPORT_ISSUE_TYPES.map((value) => (
              <option key={value} value={value}>
                {humanizeEnum(value)}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <DataTable
        rows={reports}
        rowKey={(r) => r.id}
        emptyMessage="No reports match these filters"
        columns={[
          {
            key: "id",
            header: "Report",
            render: (r) => (
              <AdminLink href={`/reports/${r.id}`} className="font-mono text-xs">
                {r.id.slice(0, 8)}…
              </AdminLink>
            ),
          },
          {
            key: "status",
            header: "Status",
            render: (r) => (
              <span className="flex flex-wrap items-center gap-1">
                <Badge variant={contentReportStatusVariant(r.status)} dot>
                  {humanizeEnum(r.status)}
                </Badge>
                {r.repliedAt ? (
                  <span title={`Replied ${formatDate(r.repliedAt)}`}>
                    <Badge variant="info">Replied</Badge>
                  </span>
                ) : null}
              </span>
            ),
          },
          { key: "issue", header: "Issue", render: (r) => humanizeEnum(r.issueType) },
          {
            key: "content",
            header: "Content",
            render: (r) => (
              <span className="text-sm">
                {truncateText(reportContentLabel(r.contentKind, r.contentTitle), 48)}
              </span>
            ),
          },
          {
            key: "description",
            header: "Description",
            render: (r) => (
              <AdminLink href={`/reports/${r.id}`} className="text-sm" title={r.description}>
                {truncateText(r.description, 80)}
              </AdminLink>
            ),
          },
          {
            key: "user",
            header: "User",
            render: (r) =>
              showIdentity ? (
                <AdminLink href={`/users/${r.userId}`} className="text-xs">
                  {senderLabel(r, maskEmail)}
                </AdminLink>
              ) : (
                <span className="text-xs text-fg-faint">hidden</span>
              ),
          },
          { key: "created", header: "Created", render: (r) => formatDate(r.createdAt) },
        ]}
      />
      <Pagination
        page={page}
        hasNext={hasNext}
        basePath="/reports"
        params={filterParamsForPagination(keep)}
      />
    </PageShell>
  );
}
