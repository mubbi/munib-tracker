export const dynamic = "force-dynamic";

import { Star } from "lucide-react";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { BarList, DonutChart } from "@/components/ui/charts";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select, Textarea } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { PlatformFilterField } from "@/components/ui/platform-filter-field";
import { SearchForm } from "@/components/ui/search-form";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { SubmitButton } from "@/components/ui/submit-button";
import { TabNav } from "@/components/ui/tab-nav";
import { withNoticeParam } from "@/lib/action-notices";
import { bulkMarkFeedbackReviewed, triageAppFeedback } from "@/lib/actions/feedback";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { feedbackRatingVariant, humanizeEnum } from "@/lib/display";
import {
  APP_FEEDBACK_STATUSES,
  FEEDBACK_BULK_MAX,
  FEEDBACK_STATUS_LABELS,
  feedbackStatusVariant,
  parseFeedbackStatusFilter,
} from "@/lib/feedback-triage";
import {
  APP_FEEDBACK_RATINGS,
  APP_FEEDBACK_TRIGGERS,
  CLIENT_PLATFORMS,
  type ClientPlatform,
  clientPlatformLabel,
} from "@/lib/filter-options";
import {
  cleanParam,
  filterParamsForPagination,
  hasActiveFilters,
  parseClientPlatform,
  parseDateRangeParams,
} from "@/lib/filters";
import { runFormAction } from "@/lib/form-action";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { canPerformSupportActions, canViewUserData } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identitySearchEvent } from "@/lib/pii-audit-core";
import {
  type AppFeedbackFilters,
  getAppFeedbackStats,
  getAppFeedbackStatusCounts,
  listAppFeedback,
} from "@/lib/queries/feedback";
import { isUuid } from "@/lib/query-conditions";
import {
  hrefWithParams,
  parseFeedbackRatingFilter,
  senderLabel,
  statusTabs,
  sumStatusCounts,
  truncateText,
} from "@/lib/support-inbox";
import { formatDate, formatNumber, maskEmail } from "@/lib/utils";

function platformLabel(platform: string | null | undefined): string {
  if (!platform) return "—";
  return (CLIENT_PLATFORMS as readonly string[]).includes(platform)
    ? clientPlatformLabel(platform as ClientPlatform)
    : platform;
}

type FeedbackPageProps = {
  searchParams: Promise<{
    q?: string;
    page?: string;
    period?: string;
    from?: string;
    to?: string;
    rating?: string;
    platform?: string;
    trigger?: string;
    userId?: string;
    status?: string;
    error?: string;
    done?: string;
    sent?: string;
  }>;
};

const MESSAGE_PREVIEW = 120;

/** Short messages inline; long ones expand in place (full text, line breaks kept). */
function FeedbackMessage({ message }: { message: string | null }) {
  const text = message?.trim();
  if (!text) return <span className="text-fg-faint">—</span>;
  if (text.length <= MESSAGE_PREVIEW) {
    return <p className="whitespace-pre-wrap break-words text-fg">{text}</p>;
  }
  return (
    <details className="max-w-prose">
      <summary className="cursor-pointer text-fg">{truncateText(text, MESSAGE_PREVIEW)}</summary>
      <p className="mt-2 whitespace-pre-wrap break-words text-fg">{text}</p>
    </details>
  );
}

export default async function FeedbackPage({ searchParams }: FeedbackPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/feedback");
  // Analytics sees feedback without who sent it (no email, user link or device id).
  const showIdentity = canViewUserData(session.role);
  // Triage writes (status, notes, bulk) are support actions; analytics stays read-only.
  const canTriage = canPerformSupportActions(session.role);
  const params = await searchParams;
  const status = parseFeedbackStatusFilter(params.status);
  const q = cleanParam(params.q);
  const page = parsePage(params.page);
  const { from, to, preset } = parseDateRangeParams(params);
  const ratingParam = cleanParam(params.rating);
  const { rating, maxRating } = parseFeedbackRatingFilter(ratingParam);
  const platform = parseClientPlatform(params.platform);
  const triggerId = cleanParam(params.trigger);
  // Per-user drill-down (from user detail) is identity data: support / super_admin only.
  const rawUserId = cleanParam(params.userId);
  const userId = showIdentity && rawUserId && isUuid(rawUserId) ? rawUserId : undefined;

  const filters: AppFeedbackFilters = {
    from,
    to,
    rating,
    maxRating,
    userId,
    platform,
    triggerId,
    status,
    q,
    includeUserIdentity: showIdentity,
  };

  const filterActive = hasActiveFilters(
    params.period,
    params.from,
    params.to,
    params.rating,
    params.platform,
    params.trigger,
    q,
    userId,
  );

  const keep = {
    q,
    period: preset ?? cleanParam(params.period),
    from: cleanParam(params.from),
    to: cleanParam(params.to),
    rating: ratingParam,
    platform: cleanParam(params.platform),
    trigger: triggerId,
    userId,
    status,
  };
  const paginationParams = filterParamsForPagination(keep);
  // Where a triage action returns to: this exact view (filters + page).
  const listPath = (() => {
    const base = hrefWithParams("/feedback", keep);
    return page > 1 ? `${base}${base.includes("?") ? "&" : "?"}page=${page}` : base;
  })();

  const [feedbackRows, stats, statusCounts] = await Promise.all([
    listAppFeedback(PAGE_SIZE + 1, pageOffset(page), filters),
    getAppFeedbackStats(filters),
    getAppFeedbackStatusCounts(filters),
  ]);
  const { rows: feedback, hasNext } = takePage(feedbackRows);
  await auditPersonalDataAccess(
    session,
    identitySearchEvent(session.role, {
      module: "feedback",
      query: q,
      resultCount: feedback.length,
      hasMore: hasNext,
    }),
  );

  const tabs = statusTabs(
    "/feedback",
    [
      { id: "", label: "All", count: sumStatusCounts(statusCounts) },
      ...APP_FEEDBACK_STATUSES.map((s) => ({
        id: s,
        label: FEEDBACK_STATUS_LABELS[s],
        count: sumStatusCounts(statusCounts, [s]),
      })),
    ],
    keep,
  );
  const newOnPage = feedback.filter((row) => row.status === "new").map((row) => row.id);

  const ratingChartData = stats.byRating.map((r) => ({
    label: `${r.rating} star${r.rating === 1 ? "" : "s"}`,
    value: r.count,
  }));
  const triggerChartData = stats.byTrigger.map((r) => ({
    label: r.triggerId ? humanizeEnum(r.triggerId) : "(none)",
    value: r.count,
  }));

  return (
    <PageShell
      title="App feedback & reviews"
      moduleLabel="4"
      icon={<Star className="h-5 w-5" />}
      description="User-sent app feedback (Settings → Send feedback): a 1–5 rating with an optional message. Store ratings never pass through here. Triage: New → Reviewed / Actioned / Archived."
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      <TabNav tabs={tabs} activeId={status ?? ""} />
      {userId ? (
        <Alert variant="info">
          Showing feedback from user{" "}
          <AdminLink href={`/users/${userId}`} className="font-mono text-xs">
            {userId.slice(0, 8)}…
          </AdminLink>
          .{" "}
          <AdminLink href={hrefWithParams("/feedback", { ...keep, userId: undefined })}>
            Show all users
          </AdminLink>
        </Alert>
      ) : null}

      <SearchForm
        action="/feedback"
        defaultValue={q ?? ""}
        placeholder={showIdentity ? "Search message, device ID, or user email…" : "Search message…"}
        hidden={keep}
      />

      <FilterBar
        action="/feedback"
        active={filterActive}
        hidden={{ q, userId, status }}
        clearHref={hrefWithParams("/feedback", { q, status })}
      >
        <DateRangeFields
          period={preset ?? params.period}
          from={params.from}
          to={params.to}
          anyTimeLabel="Any submitted"
        />
        <FilterField label="Rating">
          <Select
            name="rating"
            defaultValue={params.rating ?? ""}
            className={FILTER_CONTROL_CLASS}
            aria-label="Rating"
          >
            <option value="">All ratings</option>
            <option value="low">1–2 stars (unhappy)</option>
            {APP_FEEDBACK_RATINGS.map((value) => (
              <option key={value} value={value}>
                {value} star{value === 1 ? "" : "s"}
              </option>
            ))}
          </Select>
        </FilterField>
        <PlatformFilterField defaultValue={params.platform} />
        <FilterField label="Trigger">
          <Select
            name="trigger"
            defaultValue={params.trigger ?? ""}
            className={FILTER_CONTROL_CLASS}
            aria-label="Trigger"
          >
            <option value="">All triggers</option>
            {APP_FEEDBACK_TRIGGERS.map((value) => (
              <option key={value} value={value}>
                {humanizeEnum(value)}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Submissions"
          value={formatNumber(stats.total)}
          accent="var(--chart-1)"
          hint={filterActive ? "Filtered" : "All time"}
        />
        <StatCard
          label="Average rating"
          value={stats.avgRating != null ? `${stats.avgRating.toFixed(1)}★` : "—"}
          accent="var(--chart-2)"
          href={
            stats.lowRated > 0 && !maxRating
              ? hrefWithParams("/feedback", { ...keep, rating: "low" })
              : undefined
          }
          hint={
            stats.total > 0 ? `${formatNumber(stats.lowRated)} rated 1–2★` : "No submissions yet"
          }
        />
        <StatCard
          label="With message"
          value={formatNumber(stats.withMessage)}
          accent="var(--chart-3)"
          hint={
            stats.total > 0
              ? `${Math.round((stats.withMessage / stats.total) * 100)}% wrote text`
              : "No submissions yet"
          }
        />
        <StatCard
          label="Top platform"
          value={platformLabel(stats.byPlatform[0]?.platform)}
          accent="var(--chart-6)"
          hint={
            stats.byPlatform[0]
              ? `${formatNumber(stats.byPlatform[0].count)} submission${stats.byPlatform[0].count === 1 ? "" : "s"}`
              : "No submissions yet"
          }
        />
      </div>

      {stats.total > 0 ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCard
            title="By rating"
            description={filterActive ? "Filtered submissions" : "All submissions"}
          >
            <DonutChart data={ratingChartData} centerLabel="feedback" />
          </SectionCard>
          <SectionCard title="By trigger">
            <BarList colorByIndex data={triggerChartData} />
          </SectionCard>
        </div>
      ) : null}

      <SectionCard title="Submissions">
        <DataTable
          rows={feedback}
          rowKey={(row) => row.id}
          emptyMessage="No feedback matches these filters"
          columns={[
            ...(canTriage
              ? [
                  {
                    key: "select",
                    header: "",
                    render: (row: (typeof feedback)[number]) =>
                      row.status === "new" ? (
                        <input
                          type="checkbox"
                          name="ids"
                          value={row.id}
                          form="feedback-bulk"
                          aria-label="Select for bulk review"
                          className="h-4 w-4 cursor-pointer accent-emerald-500"
                        />
                      ) : null,
                  },
                ]
              : []),
            {
              key: "rating",
              header: "Rating",
              render: (row) => (
                <Badge variant={feedbackRatingVariant(row.rating)} dot>
                  {row.rating}★
                </Badge>
              ),
            },
            {
              key: "message",
              header: "Message",
              render: (row) => <FeedbackMessage message={row.message} />,
            },
            {
              key: "trigger",
              header: "Trigger",
              render: (row) => (row.triggerId ? humanizeEnum(row.triggerId) : "—"),
            },
            {
              key: "platform",
              header: "Platform",
              render: (row) => (
                <span className="font-mono text-xs text-fg-subtle">
                  {row.platform} · {row.appVersion}
                </span>
              ),
            },
            {
              key: "user",
              header: "User",
              render: (row) =>
                !showIdentity ? (
                  <span className="text-xs text-fg-faint">hidden</span>
                ) : row.userId ? (
                  <span className="flex flex-col gap-0.5">
                    <AdminLink href={`/users/${row.userId}`}>
                      {senderLabel(row, maskEmail)}
                    </AdminLink>
                    <AdminLink href={`/users/${row.userId}#message`} className="text-xs">
                      Message this person →
                    </AdminLink>
                  </span>
                ) : (
                  <span className="font-mono text-xs text-fg-subtle" title={row.deviceId}>
                    {senderLabel(row, maskEmail)}
                  </span>
                ),
            },
            {
              key: "created",
              header: "Submitted",
              render: (row) => formatDate(row.createdAt),
            },
            {
              key: "status",
              header: "Triage",
              className: "min-w-44",
              render: (row) => (
                <div className="flex flex-col gap-1">
                  <Badge variant={feedbackStatusVariant(row.status)} dot>
                    {FEEDBACK_STATUS_LABELS[row.status as keyof typeof FEEDBACK_STATUS_LABELS] ??
                      row.status}
                  </Badge>
                  {row.adminNotes ? (
                    <p className="max-w-56 truncate text-xs text-fg-subtle" title={row.adminNotes}>
                      {row.adminNotes}
                    </p>
                  ) : null}
                  {canTriage ? (
                    <details>
                      <summary className="cursor-pointer text-xs text-fg-subtle">Change</summary>
                      <form
                        className="mt-2 flex flex-col gap-2"
                        action={async (formData) => {
                          "use server";
                          await runFormAction(
                            listPath,
                            async () =>
                              triageAppFeedback(await getActionContext(), {
                                id: row.id,
                                status: String(formData.get("status") ?? ""),
                                adminNotes: String(formData.get("adminNotes") ?? ""),
                              }),
                            { success: withNoticeParam(listPath, "feedback_saved") },
                          );
                        }}
                      >
                        <Select
                          name="status"
                          defaultValue={row.status}
                          aria-label="Feedback status"
                        >
                          {APP_FEEDBACK_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {FEEDBACK_STATUS_LABELS[s]}
                            </option>
                          ))}
                        </Select>
                        <Textarea
                          name="adminNotes"
                          rows={2}
                          defaultValue={row.adminNotes ?? ""}
                          placeholder="Admin notes (internal)"
                          aria-label="Admin notes"
                        />
                        <SubmitButton size="sm" variant="secondary" pendingLabel="Saving…">
                          Save
                        </SubmitButton>
                      </form>
                    </details>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
        {canTriage && newOnPage.length > 0 ? (
          <form
            id="feedback-bulk"
            className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3"
            action={async (formData) => {
              "use server";
              const ids =
                formData.get("scope") === "page"
                  ? formData.getAll("pageIds")
                  : formData.getAll("ids");
              await runFormAction(
                listPath,
                async () => bulkMarkFeedbackReviewed(await getActionContext(), ids),
                {
                  success: ({ updated }) =>
                    withNoticeParam(listPath, "feedback_bulk_updated", { sent: updated }),
                },
              );
            }}
          >
            {newOnPage.map((id) => (
              <input key={id} type="hidden" name="pageIds" value={id} />
            ))}
            <p className="mr-auto text-xs text-fg-subtle">
              Bulk review marks New feedback as Reviewed (up to {FEEDBACK_BULK_MAX} at a time).
            </p>
            <SubmitButton size="sm" variant="secondary" name="scope" value="selected">
              Mark selected reviewed
            </SubmitButton>
            <SubmitButton size="sm" name="scope" value="page">
              Mark all {newOnPage.length} new on this page reviewed
            </SubmitButton>
          </form>
        ) : null}
        <Pagination page={page} hasNext={hasNext} basePath="/feedback" params={paginationParams} />
      </SectionCard>
    </PageShell>
  );
}
