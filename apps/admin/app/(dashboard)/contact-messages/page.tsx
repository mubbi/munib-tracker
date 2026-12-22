export const dynamic = "force-dynamic";

import { Mail } from "lucide-react";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { TabNav } from "@/components/ui/tab-nav";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { contactMessageStatusVariant, humanizeEnum } from "@/lib/display";
import {
  cleanParam,
  filterParamsForPagination,
  hasActiveFilters,
  parseDateRangeParams,
} from "@/lib/filters";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identitySearchEvent } from "@/lib/pii-audit-core";
import {
  CONTACT_MESSAGE_STATUSES,
  type ContactMessageFilters,
  getContactMessageStatusCounts,
  listContactMessages,
} from "@/lib/queries/contact-messages";
import { hrefWithParams, statusTabs, sumStatusCounts, truncateText } from "@/lib/support-inbox";
import { formatDate } from "@/lib/utils";

type ContactMessagesPageProps = {
  searchParams: Promise<{
    q?: string;
    page?: string;
    period?: string;
    from?: string;
    to?: string;
    status?: string;
    /** Set by "Save & next new" on the detail page when the queue is empty. */
    done?: string;
    error?: string;
  }>;
};

export default async function ContactMessagesPage({ searchParams }: ContactMessagesPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/contact-messages");
  const params = await searchParams;
  const q = cleanParam(params.q);
  const page = parsePage(params.page);
  const { from, to, preset } = parseDateRangeParams(params);
  const status = cleanParam(params.status);

  const filters: ContactMessageFilters = { from, to, status, q };

  const filterActive = hasActiveFilters(params.period, params.from, params.to);

  const keep = {
    q,
    period: preset ?? cleanParam(params.period),
    from: cleanParam(params.from),
    to: cleanParam(params.to),
    status,
  };
  const paginationParams = filterParamsForPagination(keep);

  const [rowsPlus, statusCounts] = await Promise.all([
    listContactMessages(PAGE_SIZE + 1, pageOffset(page), filters),
    getContactMessageStatusCounts(filters),
  ]);
  const { rows, hasNext } = takePage(rowsPlus);
  // Contact search matches sender name / email (module is support / super_admin only).
  await auditPersonalDataAccess(
    session,
    identitySearchEvent(session.role, {
      module: "contact_messages",
      query: q,
      resultCount: rows.length,
      hasMore: hasNext,
    }),
  );

  const tabs = statusTabs(
    "/contact-messages",
    [
      { id: "", label: "All", count: sumStatusCounts(statusCounts) },
      ...CONTACT_MESSAGE_STATUSES.map((s) => ({
        id: s,
        label: humanizeEnum(s),
        count: sumStatusCounts(statusCounts, [s]),
      })),
    ],
    keep,
  );

  return (
    <PageShell
      title="Contact messages"
      moduleLabel="14"
      icon={<Mail className="h-5 w-5" />}
      description="Marketing-site contact form submissions. Add notes for context and reminders."
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      <TabNav tabs={tabs} activeId={status ?? ""} />

      <SearchForm
        action="/contact-messages"
        defaultValue={q}
        placeholder="Search name, email, message…"
        hidden={keep}
      />

      <FilterBar
        action="/contact-messages"
        active={filterActive}
        hidden={{ q, status }}
        clearHref={hrefWithParams("/contact-messages", { q, status })}
      >
        <DateRangeFields period={keep.period} from={params.from} to={params.to} />
      </FilterBar>

      <SectionCard title="Inbox">
        <DataTable
          rows={rows}
          rowKey={(row) => row.id}
          emptyMessage="No contact messages match these filters"
          columns={[
            {
              key: "status",
              header: "Status",
              render: (row) => (
                <Badge variant={contactMessageStatusVariant(row.status)} dot>
                  {humanizeEnum(row.status)}
                </Badge>
              ),
            },
            {
              key: "from",
              header: "From",
              render: (row) => (
                <div className="flex flex-col">
                  <span className="font-medium">{row.name}</span>
                  <span className="text-xs text-fg-muted">{row.email}</span>
                </div>
              ),
            },
            {
              key: "message",
              header: "Message",
              render: (row) => (
                <AdminLink href={`/contact-messages/${row.id}`} className="text-sm">
                  {truncateText(row.message, 100)}
                </AdminLink>
              ),
            },
            {
              key: "notes",
              header: "Notes",
              render: (row) =>
                row.adminNotes?.trim() ? (
                  <span className="text-xs text-fg-muted">{truncateText(row.adminNotes, 60)}</span>
                ) : (
                  "—"
                ),
            },
            {
              key: "created",
              header: "Received",
              render: (row) => formatDate(row.createdAt),
            },
          ]}
        />
        <Pagination
          page={page}
          hasNext={hasNext}
          basePath="/contact-messages"
          params={paginationParams}
        />
      </SectionCard>
    </PageShell>
  );
}
