export const dynamic = "force-dynamic";

import { Users } from "lucide-react";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Select } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { SearchForm } from "@/components/ui/search-form";
import { DataTable, PageShell } from "@/components/ui/shell";
import { TabNav } from "@/components/ui/tab-nav";
import { assertUserDataAccess } from "@/lib/auth/action-guards";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import {
  cleanParam,
  filterParamsForPagination,
  hasActiveFilters,
  parseDateRangeParams,
} from "@/lib/filters";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identitySearchEvent } from "@/lib/pii-audit-core";
import { countUsersExtended, searchUsersExtended } from "@/lib/queries/users";
import { parseUserSort, resolveUserSegment, USER_SEGMENTS } from "@/lib/user-support";
import {
  formatDate,
  formatNumber,
  formatRelativeTime,
  isTombstoneEmail,
  maskEmail,
} from "@/lib/utils";

type UsersPageProps = {
  searchParams: Promise<{
    q?: string;
    page?: string;
    period?: string;
    from?: string;
    to?: string;
    provider?: string;
    accountType?: string;
    guestQuality?: string;
    sort?: string;
  }>;
};

/** Segment tab link: keeps search + other filters, swaps the account filters, drops paging. */
function segmentHref(
  current: Record<string, string | undefined>,
  segment: Record<string, string>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (value && key !== "accountType" && key !== "guestQuality") query.set(key, value);
  }
  for (const [key, value] of Object.entries(segment)) query.set(key, value);
  const qs = query.toString();
  return qs ? `/users?${qs}` : "/users";
}

export default async function UsersPage({ searchParams }: UsersPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/users");
  // Belt and braces with the module guard: user-level data is support + super_admin only.
  assertUserDataAccess(session.role);
  const params = await searchParams;
  const q = params.q ?? "";
  const page = parsePage(params.page);
  const { from, to, preset } = parseDateRangeParams(params);
  const provider = cleanParam(params.provider);
  // Guest quality implies guests: the select, tabs and pagination all show the effective value.
  const {
    accountType,
    guestQuality,
    segment: activeSegment,
  } = resolveUserSegment(cleanParam(params.accountType), cleanParam(params.guestQuality));
  const sort = parseUserSort(cleanParam(params.sort));

  const filterActive = hasActiveFilters(
    params.period,
    params.from,
    params.to,
    params.provider,
    params.accountType,
    params.guestQuality,
    params.sort,
  );

  const paginationParams = filterParamsForPagination({
    q,
    period: preset ?? cleanParam(params.period),
    from: cleanParam(params.from),
    to: cleanParam(params.to),
    provider,
    accountType,
    guestQuality,
    sort: sort === "created" ? undefined : sort,
  });
  // Everything but the search box itself — searching keeps the active segment and filters.
  const { q: _q, ...nonSearchParams } = paginationParams;

  const searchFilters = { from, to, provider, accountType, guestQuality, sort };
  const [pageRows, total] = await Promise.all([
    searchUsersExtended(q, PAGE_SIZE + 1, pageOffset(page), searchFilters),
    countUsersExtended(q, searchFilters),
  ]);
  const { rows: users, hasNext } = takePage(pageRows, PAGE_SIZE);
  // Every Users search can match identity (email, device id, user id).
  await auditPersonalDataAccess(
    session,
    identitySearchEvent(session.role, {
      module: "users",
      query: q,
      resultCount: users.length,
      hasMore: hasNext,
    }),
  );

  return (
    <PageShell
      title="Users"
      moduleLabel="2"
      icon={<Users className="h-5 w-5" />}
      description="Search by email, UUID, display name or device id. Guests are verified once a person is evident — unverified guests are crawler renders or single short visits."
    >
      <SearchForm
        action="/users"
        defaultValue={q}
        placeholder="Email, UUID, device id…"
        hidden={nonSearchParams}
      />
      <TabNav
        activeId={activeSegment}
        tabs={USER_SEGMENTS.map((segment) => ({
          id: segment.id,
          label: segment.label,
          href: segmentHref(paginationParams, segment.params),
        }))}
      />
      <FilterBar
        action="/users"
        active={filterActive}
        applyLabel="Apply filters"
        hidden={{ q }}
        clearHref={q ? `/users?${new URLSearchParams({ q }).toString()}` : undefined}
      >
        <DateRangeFields period={preset ?? params.period} from={params.from} to={params.to} />
        <FilterField label="Account type">
          <Select
            name="accountType"
            defaultValue={accountType ?? ""}
            className={FILTER_CONTROL_CLASS}
          >
            <option value="">Any</option>
            <option value="user">Linked</option>
            <option value="guest">Guest</option>
            <option value="closed">Closed (deleted)</option>
          </Select>
        </FilterField>
        <FilterField label="Guest quality">
          <Select
            name="guestQuality"
            defaultValue={guestQuality ?? ""}
            className={FILTER_CONTROL_CLASS}
          >
            <option value="">Any</option>
            <option value="verified">Verified (person evident)</option>
            <option value="unverified">Unverified (crawler / single visit)</option>
          </Select>
        </FilterField>
        <FilterField label="Provider">
          <Select name="provider" defaultValue={provider ?? ""} className={FILTER_CONTROL_CLASS}>
            <option value="">Any</option>
            <option value="google">Google</option>
            <option value="apple">Apple</option>
            <option value="facebook">Facebook</option>
          </Select>
        </FilterField>
        <FilterField label="Sort by">
          <Select name="sort" defaultValue={sort} className={FILTER_CONTROL_CLASS}>
            <option value="created">Newest sign-ups</option>
            <option value="lastActive">Last active</option>
          </Select>
        </FilterField>
      </FilterBar>

      <p className="text-sm text-fg-subtle" aria-live="polite">
        {formatNumber(total)} {total === 1 ? "account matches" : "accounts match"}
        {q ? <> &ldquo;{q}&rdquo;</> : null}
      </p>

      <DataTable
        rows={users}
        rowKey={(u) => u.id}
        columns={[
          {
            key: "id",
            header: "User",
            render: (u) => (
              <AdminLink href={`/users/${u.id}`} className="font-mono text-xs">
                {u.id.slice(0, 8)}…
              </AdminLink>
            ),
          },
          {
            key: "email",
            header: "Email",
            render: (u) => (u.email ? maskEmail(u.email) : "—"),
          },
          {
            key: "name",
            header: "Name",
            render: (u) => u.displayName ?? "—",
          },
          {
            key: "type",
            header: "Type",
            render: (u) =>
              isTombstoneEmail(u.email) ? (
                <span title="The person deleted their account; the row is kept tombstoned">
                  <Badge variant="muted">Closed</Badge>
                </span>
              ) : u.accountType === "user" ? (
                <Badge variant="brand">Linked</Badge>
              ) : u.humanSignal ? (
                <Badge variant="info">Guest · verified</Badge>
              ) : (
                <span title="One short session and nothing else: a crawler render or a single visit">
                  <Badge variant="muted">Guest · unverified</Badge>
                </span>
              ),
          },
          {
            key: "provider",
            header: "Provider",
            render: (u) => u.provider ?? "—",
          },
          {
            key: "created",
            header: "Created",
            render: (u) => formatDate(u.createdAt),
          },
          {
            key: "lastActive",
            header: "Last active",
            render: (u) => (
              <span title={formatDate(u.lastActiveAt)}>{formatRelativeTime(u.lastActiveAt)}</span>
            ),
          },
        ]}
      />
      <Pagination page={page} hasNext={hasNext} basePath="/users" params={paginationParams} />
    </PageShell>
  );
}
