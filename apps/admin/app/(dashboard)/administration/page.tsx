export const dynamic = "force-dynamic";

import { ADMIN_ROLES } from "@munib-tracker/db/schema";
import { ShieldEllipsis, Trash2 } from "lucide-react";
import { adminRoleLabel } from "@/components/layout/nav-icons";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { BarList, DonutChart } from "@/components/ui/charts";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { DateRangeFields } from "@/components/ui/date-range-fields";
import { DescriptionList } from "@/components/ui/description-list";
import { Field, FormActions } from "@/components/ui/field";
import { FILTER_CONTROL_CLASS, FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { type ActionNoticeCode, withNoticeParam } from "@/lib/action-notices";
import {
  createAdminUser,
  revokeAdminSession,
  toggleAdminUser,
  updateAdminRole,
} from "@/lib/actions/support";
import {
  administrationHref,
  currentAdministrationHref,
  otherSectionParams,
} from "@/lib/administration-filters";
import { getGoogleRedirectUri } from "@/lib/auth/google";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { getAdminEnv } from "@/lib/env";
import {
  cleanParam,
  filterParamsForPagination,
  hasActiveFilters,
  parseDateRangeParams,
  parseOptionalBool,
} from "@/lib/filters";
import { runFormAction } from "@/lib/form-action";
import { PAGE_SIZE, pageOffset, parsePage, takePage } from "@/lib/pagination";
import { canManageAdmins, canViewUserData } from "@/lib/permissions";
import { describePiiAuditTarget } from "@/lib/pii-audit-core";
import {
  type AuditLogFilters,
  getAuditActionCounts,
  listAdminSessions,
  listAdminUsers,
  listAuditFilterOptions,
  listAuditLog,
} from "@/lib/queries/admin";
import { userAgentLabel } from "@/lib/user-agent-label";
import { countBy, formatDate, formatRelativeTime } from "@/lib/utils";

type AdministrationPageProps = {
  searchParams: Promise<{
    page?: string;
    period?: string;
    from?: string;
    to?: string;
    action?: string;
    actor?: string;
    targetType?: string;
    role?: string;
    enabled?: string;
    sessionPeriod?: string;
    sessionFrom?: string;
    sessionTo?: string;
    error?: string;
    done?: string;
  }>;
};

export default async function AdministrationPage({ searchParams }: AdministrationPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/administration");
  const params = await searchParams;
  const page = parsePage(params.page);
  const { from, to, preset } = parseDateRangeParams(params);
  const sessionRange = parseDateRangeParams({
    period: params.sessionPeriod,
    from: params.sessionFrom,
    to: params.sessionTo,
  });
  const roleParam = cleanParam(params.role);
  // Only a known role filters the list; anything else from the URL is ignored.
  const role = ADMIN_ROLES.find((r) => r === roleParam);
  const enabled = parseOptionalBool(params.enabled);
  const auditFilters: AuditLogFilters = {
    from,
    to,
    action: cleanParam(params.action),
    adminEmail: cleanParam(params.actor),
    targetType: cleanParam(params.targetType),
  };

  const auditFilterActive = hasActiveFilters(
    params.period,
    params.from,
    params.to,
    params.action,
    params.actor,
    params.targetType,
  );
  const adminFilterActive = hasActiveFilters(params.role, params.enabled);
  const sessionFilterActive = hasActiveFilters(
    params.sessionPeriod,
    params.sessionFrom,
    params.sessionTo,
  );

  const paginationParams = filterParamsForPagination({
    period: preset ?? cleanParam(params.period),
    from: cleanParam(params.from),
    to: cleanParam(params.to),
    action: params.action,
    actor: params.actor,
    targetType: params.targetType,
    role: params.role,
    enabled: params.enabled,
    sessionPeriod: sessionRange.preset ?? cleanParam(params.sessionPeriod),
    sessionFrom: cleanParam(params.sessionFrom),
    sessionTo: cleanParam(params.sessionTo),
  });

  const [admins, sessions, auditRows, auditCounts, auditOptions] = await Promise.all([
    listAdminUsers({ role, enabled }),
    listAdminSessions({ from: sessionRange.from, to: sessionRange.to }),
    listAuditLog(PAGE_SIZE + 1, pageOffset(page), auditFilters),
    getAuditActionCounts(auditFilters),
    listAuditFilterOptions(),
  ]);
  const { rows: audit, hasNext: auditHasNext } = takePage(auditRows);
  const canManage = canManageAdmins(session.role);
  const showUserLinks = canViewUserData(session.role);
  // Form actions return to the same filters / audit page, with a fixed notice or error code.
  const returnTo = currentAdministrationHref(params);
  const done = (code: ActionNoticeCode) => ({ success: withNoticeParam(returnTo, code) });
  const keepFor = (section: "admins" | "sessions" | "audit") => otherSectionParams(params, section);
  const env = getAdminEnv();
  const redirectUri = getGoogleRedirectUri();

  return (
    <PageShell
      title="Administration"
      moduleLabel="11"
      icon={<ShieldEllipsis className="h-5 w-5" />}
      description="Google allowlist, roles, sessions, and audit log."
    >
      <ActionErrorAlert error={params.error} />
      <ActionNoticeAlert params={params} />
      {canManage ? (
        <SectionCard
          title="Provision admin"
          description="Add a Google account to the sign-in allowlist."
        >
          <form
            className="space-y-5"
            action={async (formData) => {
              "use server";
              await runFormAction(
                returnTo,
                async () =>
                  createAdminUser(await getActionContext(), {
                    email: String(formData.get("email") ?? ""),
                    role: String(formData.get("role") ?? "support") as (typeof ADMIN_ROLES)[number],
                  }),
                done("admin_created"),
              );
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Google email" required>
                <Input name="email" type="email" required placeholder="name@company.com" />
              </Field>
              <Field label="Role" hint="Grant the least access the person needs.">
                {/* Least privilege by default — never preselect super_admin. */}
                <Select name="role" defaultValue="support">
                  {ADMIN_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {adminRoleLabel(role)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <FormActions>
              <ConfirmSubmit
                variant="primary"
                size="sm"
                title="Provision admin"
                message="Add this Google email to the admin allowlist with the selected role?"
                confirmLabel="Provision"
              >
                Provision admin
              </ConfirmSubmit>
            </FormActions>
          </form>
        </SectionCard>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Admins by role">
          <DonutChart
            data={countBy(admins, (a) => adminRoleLabel(a.role))}
            centerLabel="admins"
            emptyMessage="No admins"
          />
        </SectionCard>
        <SectionCard
          title="Top audit actions"
          description={
            auditFilterActive
              ? "Most frequent actions matching the audit-log filters — click one to filter"
              : "Most frequent actions across the whole audit log — click one to filter"
          }
        >
          <BarList
            colorByIndex
            data={auditCounts.map((r) => ({
              label: r.action,
              value: r.count,
              href: administrationHref({
                ...keepFor("audit"),
                ...auditParamsFor(params),
                action: r.action,
              }),
            }))}
            emptyMessage="No audit entries"
          />
        </SectionCard>
      </div>

      {canManage ? (
        <SectionCard
          title="Google OAuth client (env)"
          description="Sign-in config for admin.munibtracker.app — separate from the mobile OAuth clients."
        >
          <DescriptionList
            items={[
              {
                term: "GOOGLE_CLIENT_ID",
                description: env.GOOGLE_CLIENT_ID ? (
                  <Badge variant="brand" dot>
                    set (server)
                  </Badge>
                ) : (
                  <Badge variant="danger" dot>
                    missing
                  </Badge>
                ),
              },
              {
                term: "GOOGLE_CLIENT_SECRET",
                description: env.GOOGLE_CLIENT_SECRET ? (
                  <Badge variant="brand" dot>
                    set (server)
                  </Badge>
                ) : (
                  <Badge variant="danger" dot>
                    missing
                  </Badge>
                ),
              },
              {
                term: "Authorized redirect URI",
                description: <span className="font-mono text-xs break-all">{redirectUri}</span>,
              },
              {
                term: "Admin origin",
                description: <span className="font-mono text-xs break-all">{env.ADMIN_URL}</span>,
              },
            ]}
          />
        </SectionCard>
      ) : null}

      <SectionCard title="Admin users">
        <FilterBar
          action="/administration"
          active={adminFilterActive}
          applyLabel="Filter admins"
          hidden={keepFor("admins")}
          clearHref={administrationHref(keepFor("admins"))}
        >
          <FilterField label="Role">
            <Select
              name="role"
              defaultValue={params.role ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Admin role"
            >
              <option value="">All roles</option>
              {ADMIN_ROLES.map((r) => (
                <option key={r} value={r}>
                  {adminRoleLabel(r)}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Status">
            <Select
              name="enabled"
              defaultValue={params.enabled ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Enabled status"
            >
              <option value="">All</option>
              <option value="1">Enabled</option>
              <option value="0">Disabled</option>
            </Select>
          </FilterField>
        </FilterBar>
        <DataTable
          rows={admins}
          rowKey={(a) => a.id}
          columns={[
            {
              key: "email",
              header: "Email",
              render: (a) => (
                <span className="font-medium text-fg">
                  {a.email}
                  {a.id === session.adminUserId ? (
                    <span className="ml-2 text-xs font-normal text-fg-subtle">(you)</span>
                  ) : null}
                </span>
              ),
            },
            { key: "role", header: "Role", render: (a) => <Badge>{adminRoleLabel(a.role)}</Badge> },
            {
              key: "enabled",
              header: "Status",
              render: (a) => (
                <Badge variant={a.enabled ? "brand" : "muted"}>
                  {a.enabled ? "enabled" : "disabled"}
                </Badge>
              ),
            },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (a) =>
                canManage && a.id !== session.adminUserId ? (
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <form
                      className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:items-center"
                      action={async (formData) => {
                        "use server";
                        await runFormAction(
                          returnTo,
                          async () =>
                            updateAdminRole(
                              await getActionContext(),
                              a.id,
                              String(
                                formData.get("role") ?? a.role,
                              ) as (typeof ADMIN_ROLES)[number],
                            ),
                          done("admin_updated"),
                        );
                      }}
                    >
                      <Select
                        name="role"
                        defaultValue={a.role}
                        className="w-full py-1.5 text-xs sm:w-auto"
                        aria-label={`Role for ${a.email}`}
                      >
                        {ADMIN_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {adminRoleLabel(role)}
                          </option>
                        ))}
                      </Select>
                      <ConfirmSubmit
                        variant="secondary"
                        size="sm"
                        title="Change admin role"
                        message={`Change ${a.email}'s role from ${adminRoleLabel(a.role)} to the role selected in the dropdown? Their access changes on their next request.`}
                        confirmLabel="Set role"
                      >
                        Update
                      </ConfirmSubmit>
                    </form>
                    <form
                      action={async () => {
                        "use server";
                        await runFormAction(
                          returnTo,
                          async () => toggleAdminUser(await getActionContext(), a.id, !a.enabled),
                          done("admin_updated"),
                        );
                      }}
                    >
                      <ConfirmSubmit
                        variant={a.enabled ? "danger" : "secondary"}
                        size="sm"
                        tone={a.enabled ? "danger" : "default"}
                        title={a.enabled ? "Disable admin" : "Enable admin"}
                        message={
                          a.enabled
                            ? `Disable ${a.email}? They lose admin access immediately and their sessions are deleted.`
                            : `Re-enable admin access for ${a.email}?`
                        }
                        confirmLabel={a.enabled ? "Disable" : "Enable"}
                      >
                        {a.enabled ? "Disable" : "Enable"}
                      </ConfirmSubmit>
                    </form>
                  </div>
                ) : (
                  <span className="text-fg-faint">
                    {a.id === session.adminUserId ? "You" : "—"}
                  </span>
                ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Admin sessions"
        description="Signed-in admin devices that haven't expired yet. Revoking signs that device out."
      >
        <FilterBar
          action="/administration"
          active={sessionFilterActive}
          applyLabel="Filter sessions"
          hidden={keepFor("sessions")}
          clearHref={administrationHref(keepFor("sessions"))}
        >
          <FilterField label="Period">
            <Select
              name="sessionPeriod"
              defaultValue={sessionRange.preset ?? params.sessionPeriod ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Session period"
            >
              <option value="">Any last used</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="365d">Last 12 months</option>
              <option value="custom">Custom range</option>
            </Select>
          </FilterField>
          <FilterField label="From">
            <Input
              type="date"
              name="sessionFrom"
              defaultValue={params.sessionFrom ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Session from"
            />
          </FilterField>
          <FilterField label="To">
            <Input
              type="date"
              name="sessionTo"
              defaultValue={params.sessionTo ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Session to"
            />
          </FilterField>
        </FilterBar>
        <DataTable
          rows={sessions}
          rowKey={(s) => s.id}
          emptyMessage="No live admin sessions match these filters."
          columns={[
            {
              key: "email",
              header: "Admin",
              render: (s) => (
                <span>
                  {s.email}
                  {s.id === session.sessionId ? (
                    <span className="ml-2 text-xs text-fg-subtle">(this session)</span>
                  ) : null}
                </span>
              ),
            },
            {
              key: "role",
              header: "Role",
              render: (s) => <Badge>{adminRoleLabel(s.role)}</Badge>,
            },
            {
              key: "device",
              header: "Device",
              render: (s) => (
                <span title={s.userAgent ?? undefined}>{userAgentLabel(s.userAgent)}</span>
              ),
            },
            { key: "ip", header: "IP", render: (s) => s.ipAddress ?? "—" },
            {
              key: "created",
              header: "Signed in",
              render: (s) => (
                <span title={formatDate(s.createdAt)}>{formatRelativeTime(s.createdAt)}</span>
              ),
            },
            {
              key: "last",
              header: "Last used",
              render: (s) => (
                <span title={formatDate(s.lastUsedAt)}>{formatRelativeTime(s.lastUsedAt)}</span>
              ),
            },
            { key: "expires", header: "Expires", render: (s) => formatDate(s.expiresAt) },
            {
              key: "actions",
              header: "Actions",
              className: "text-right",
              render: (s) =>
                canManage && s.id !== session.sessionId ? (
                  <div className="flex justify-end">
                    <RevokeSessionButton sessionId={s.id} email={s.email} returnTo={returnTo} />
                  </div>
                ) : (
                  <span className="text-fg-faint">—</span>
                ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard title="Audit log" description="Times in UTC. Expand Details for what changed.">
        <FilterBar
          action="/administration"
          active={auditFilterActive}
          applyLabel="Filter audit log"
          hidden={keepFor("audit")}
          clearHref={administrationHref(keepFor("audit"))}
        >
          <DateRangeFields period={preset ?? params.period} from={params.from} to={params.to} />
          <FilterField label="Action">
            <Select
              name="action"
              defaultValue={params.action ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Action"
            >
              <option value="">All actions</option>
              {withSelected(auditOptions.actions, params.action).map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Actor email">
            <Input
              name="actor"
              defaultValue={params.actor ?? ""}
              placeholder="admin@…"
              className={FILTER_CONTROL_CLASS}
              aria-label="Actor email"
            />
          </FilterField>
          <FilterField label="Target type">
            <Select
              name="targetType"
              defaultValue={params.targetType ?? ""}
              className={FILTER_CONTROL_CLASS}
              aria-label="Target type"
            >
              <option value="">All targets</option>
              {withSelected(auditOptions.targetTypes, params.targetType).map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </FilterField>
        </FilterBar>
        <DataTable
          rows={audit}
          rowKey={(r) => r.id}
          emptyMessage="No audit entries match these filters."
          columns={[
            { key: "when", header: "When", render: (r) => formatDate(r.createdAt) },
            {
              key: "who",
              header: "Actor",
              render: (r) => (
                <span>
                  {r.adminEmail}
                  <span className="block text-xs text-fg-subtle">
                    {adminRoleLabel(r.adminRole)}
                  </span>
                </span>
              ),
            },
            {
              key: "action",
              header: "Action",
              render: (r) => <Badge variant="muted">{r.action}</Badge>,
            },
            {
              key: "target",
              header: "Target",
              // Personal-data searches show module + result count; the query is only a keyed hash.
              render: (r) => <AuditTarget row={r} linkUsers={showUserLinks} />,
            },
            {
              key: "details",
              header: "Details",
              render: (r) => <AuditMetadata metadata={r.metadata} />,
            },
          ]}
        />
        <Pagination
          page={page}
          hasNext={auditHasNext}
          basePath="/administration"
          params={paginationParams}
        />
      </SectionCard>
    </PageShell>
  );
}

/** Audit-log params only (the "Top audit actions" links replace the action filter). */
function auditParamsFor(params: Record<string, string | undefined>) {
  return {
    period: params.period,
    from: params.from,
    to: params.to,
    actor: params.actor,
    targetType: params.targetType,
  };
}

/** Options plus the current value, so a filter from a link still shows as selected. */
function withSelected(options: string[], selected: string | undefined): string[] {
  const value = selected?.trim();
  return value && !options.includes(value) ? [value, ...options] : options;
}

type AuditRow = Awaited<ReturnType<typeof listAuditLog>>[number];

function AuditTarget({ row, linkUsers }: { row: AuditRow; linkUsers: boolean }) {
  const pii = describePiiAuditTarget(row);
  if (pii) return <span>{pii}</span>;
  if (!row.targetType && !row.targetId) return <span className="text-fg-faint">—</span>;
  if (row.targetType === "user" && row.targetId && linkUsers) {
    return (
      <span>
        user:{" "}
        <AdminLink
          href={`/users/${encodeURIComponent(row.targetId)}`}
          className="font-mono text-xs"
        >
          {row.targetId.slice(0, 8)}…
        </AdminLink>
      </span>
    );
  }
  return (
    <span className="break-all">
      {row.targetType ?? "?"}:<span className="font-mono text-xs">{row.targetId ?? ""}</span>
    </span>
  );
}

function AuditMetadata({ metadata }: { metadata: Record<string, unknown> | null }) {
  if (!metadata || Object.keys(metadata).length === 0) {
    return <span className="text-fg-faint">—</span>;
  }
  return (
    <details className="max-w-xs text-xs">
      <summary className="cursor-pointer text-fg-muted hover:text-fg">
        {Object.keys(metadata).slice(0, 3).join(", ")}
        {Object.keys(metadata).length > 3 ? "…" : ""}
      </summary>
      <pre className="mt-2 max-h-60 overflow-auto rounded-md bg-surface-muted/60 p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-fg">
        {JSON.stringify(metadata, null, 2)}
      </pre>
    </details>
  );
}

function RevokeSessionButton({
  sessionId,
  email,
  returnTo,
}: {
  sessionId: number;
  email: string;
  returnTo: string;
}) {
  return (
    <form
      action={async () => {
        "use server";
        await runFormAction(
          returnTo,
          async () => revokeAdminSession(await getActionContext(), sessionId),
          { success: withNoticeParam(returnTo, "admin_session_revoked") },
        );
      }}
    >
      <ConfirmSubmit
        variant="danger"
        size="sm"
        tone="danger"
        title="Revoke admin session"
        message={`Revoke this session for ${email}? That device is signed out immediately.`}
        confirmLabel="Revoke"
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
        Revoke
      </ConfirmSubmit>
    </form>
  );
}
