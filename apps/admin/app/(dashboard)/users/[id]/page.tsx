export const dynamic = "force-dynamic";

import {
  GUEST_FOOTPRINT_COLUMNS,
  GUEST_PURGE_DEFAULT_DAYS,
} from "@munib-tracker/shared/guest-retention";
import { UserCog } from "lucide-react";
import { notFound } from "next/navigation";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { AdminLink } from "@/components/ui/admin-link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { DescriptionList } from "@/components/ui/description-list";
import { DataTable, PageShell, SectionCard, StatCard } from "@/components/ui/shell";
import { MessageUserForm } from "@/components/users/message-user-form";
import { UserDiagnosticsCard } from "@/components/users/user-diagnostics-card";
import { withNoticeParam } from "@/lib/action-notices";
import {
  clearUserPushTokens,
  markAllNotificationsRead,
  messageUser,
  revokeAllUserSessions,
  revokeUserSession,
  sendTestPushToUser,
} from "@/lib/actions/support";
import { assertUserDataAccess } from "@/lib/auth/action-guards";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { displayDeviceId, displayStoredDeviceId } from "@/lib/device-id";
import { clientOsLabel, pushTokenKindLabel } from "@/lib/display";
import { runFormAction } from "@/lib/form-action";
import { classifyGuest } from "@/lib/guest-quality";
import { hrefIfAllowed } from "@/lib/module-links";
import { canPerformSupportActions } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identityViewEvent } from "@/lib/pii-audit-core";
import { getUserDetail, getUserDiagnostics } from "@/lib/queries/users";
import {
  estimatedGuestPurgeAt,
  FOOTPRINT_LABELS,
  footprintLink,
  isSessionActive,
  type SupportChange,
  UNVERIFY_WARNING,
  unverifiedGuestSummary,
  wouldUnverifyGuest,
} from "@/lib/user-support";
import {
  formatDate,
  formatNumber,
  formatRelativeTime,
  isTombstoneEmail,
  maskEmail,
} from "@/lib/utils";

type UserDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string; sent?: string; failed?: string }>;
};

export default async function UserDetailPage({ params, searchParams }: UserDetailPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/users");
  // Belt and braces with the module guard: user-level data is support + super_admin only.
  assertUserDataAccess(session.role);
  const { id: userId } = await params;
  if (!userId?.trim()) notFound();
  const query = await searchParams;

  const [detail, diagnostics] = await Promise.all([
    getUserDetail(userId),
    getUserDiagnostics(userId),
  ]);
  if (!detail) notFound();
  await auditPersonalDataAccess(
    session,
    identityViewEvent(session.role, {
      action: "view_user",
      targetType: "user",
      targetId: detail.user.id,
    }),
  );

  const path = `/users/${detail.user.id}`;
  const now = new Date();
  const canAct = canPerformSupportActions(session.role);
  const evidence = {
    accountType: detail.user.accountType,
    sessions: detail.sessions,
    footprints: detail.footprints,
  };
  const quality = classifyGuest(evidence);
  const closed = isTombstoneEmail(detail.user.email);
  const accountLabel = closed
    ? "Closed"
    : quality.kind === "linked"
      ? "Linked"
      : quality.kind === "verified"
        ? "Guest (verified)"
        : "Guest (unverified)";
  const lastActive = detail.sessions.reduce<Date | null>((latest, s) => {
    const at = s.rotatedAt ?? s.createdAt;
    return !latest || at > latest ? at : latest;
  }, null);
  const activeSessions = detail.sessions.filter((s) => isSessionActive(s, now)).length;
  const email = detail.user.email;
  // The heading never shows a raw email (or a closed account's tombstone address).
  const title =
    detail.user.displayName ||
    (email && !isTombstoneEmail(email) ? maskEmail(email) : null) ||
    `User ${detail.user.id.slice(0, 8)}`;
  const footprintRows = GUEST_FOOTPRINT_COLUMNS.map(({ table }) => ({
    table,
    label: FOOTPRINT_LABELS[table],
    count: detail.footprints[table] ?? 0,
    link: footprintLink(table, detail.user.id),
  })).filter((r) => r.count > 0);
  const unverifyWarning = (change: SupportChange) =>
    wouldUnverifyGuest(evidence, change) ? (
      <p className="text-warning">{UNVERIFY_WARNING}</p>
    ) : null;

  return (
    <PageShell
      title={title}
      moduleLabel="2"
      icon={<UserCog className="h-5 w-5" />}
      description="Account, data footprint, auth sessions, push tokens and recent in-app notifications."
      actions={
        <AdminLink href="/users" className="text-sm">
          ← All users
        </AdminLink>
      }
    >
      <ActionErrorAlert error={query.error} />
      <ActionNoticeAlert params={query} />
      {closed ? (
        <Alert variant="info" title="Closed account">
          This person deleted their account: app data, sessions and sign-in identity were removed
          and the email tombstoned. The row stays for history and is not counted in people totals.
        </Alert>
      ) : null}
      {quality.kind === "verified" ? (
        <Alert variant="info" title="Verified guest">
          A person is evident: {quality.reasons.join(", ")}.
        </Alert>
      ) : null}
      {quality.kind === "unverified" ? (
        <Alert variant="warning" title="Unverified guest">
          {unverifiedGuestSummary(detail.sessions.length)} Not counted in dashboard totals or
          active-user metrics. Unless it gains data, the API's cleanup job deletes it from about{" "}
          {formatDate(estimatedGuestPurgeAt(detail.user, detail.sessions))} (
          {GUEST_PURGE_DEFAULT_DAYS} days after sign-up by default, and never while a session can
          still be refreshed).
        </Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Account" value={accountLabel} />
        <StatCard
          label="Last active"
          value={formatRelativeTime(lastActive)}
          hint={lastActive ? formatDate(lastActive) : undefined}
        />
        <StatCard
          label="Active sessions"
          value={formatNumber(activeSessions)}
          hint={`${formatNumber(detail.sessions.length)} in total`}
        />
        <StatCard label="Push tokens" value={formatNumber(detail.pushTokens.length)} />
      </div>

      <SectionCard title="Account">
        <DescriptionList
          items={[
            {
              term: "User ID",
              description: <span className="font-mono text-xs">{detail.user.id}</span>,
            },
            { term: "Email", description: email ? maskEmail(email) : "—" },
            { term: "Display name", description: detail.user.displayName ?? "—" },
            { term: "Provider", description: detail.user.provider ?? "—" },
            {
              // Only sha256(deviceId) is shown; the legacy plaintext column is never read.
              term: "Device ID (hash)",
              description: (
                <span className="font-mono text-xs">{displayDeviceId(detail.user)}</span>
              ),
            },
            { term: "Created", description: formatDate(detail.user.createdAt) },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Data footprint"
        description="Rows this account owns. Any of them marks a guest as verified and keeps it from cleanup."
      >
        <DataTable
          rows={footprintRows}
          rowKey={(r) => r.table}
          emptyMessage="No data beyond auth sessions"
          columns={[
            {
              key: "label",
              header: "Data",
              render: (r) => {
                const href = r.link
                  ? hrefIfAllowed(session.role, r.link.module, r.link.href)
                  : undefined;
                return href ? <AdminLink href={href}>{r.label}</AdminLink> : r.label;
              },
            },
            { key: "count", header: "Rows", render: (r) => formatNumber(r.count) },
          ]}
        />
      </SectionCard>

      <UserDiagnosticsCard diagnostics={diagnostics} now={now} />

      <SectionCard
        title="Auth sessions"
        description="A session works while its refresh token is valid; revoking signs that device out."
        action={
          canAct && activeSessions > 0 ? (
            <form
              action={async () => {
                "use server";
                // Re-resolve the session at call time: render-time closures would let a
                // revoked / demoted admin replay the encrypted bound args.
                await runFormAction(
                  path,
                  async () => revokeAllUserSessions(await getActionContext(), userId),
                  { success: withNoticeParam(path, "sessions_revoked") },
                );
              }}
            >
              <ConfirmSubmit
                variant="danger"
                size="sm"
                tone="danger"
                title="Sign out everywhere"
                message="Revoke every auth session for this account? Each device is signed out and must sign in (or resume as a guest) again."
                detail={unverifyWarning({ kind: "revokeAllSessions" })}
                confirmLabel="Revoke all"
                pendingLabel="Revoking…"
              >
                Revoke all sessions
              </ConfirmSubmit>
            </form>
          ) : null
        }
      >
        <DataTable
          rows={detail.sessions}
          rowKey={(s) => s.id}
          emptyMessage="No sessions"
          columns={[
            {
              key: "id",
              header: "Session",
              render: (s) => <span className="font-mono text-xs">{s.id.slice(0, 8)}…</span>,
            },
            {
              key: "state",
              header: "State",
              render: (s) =>
                isSessionActive(s, now) ? (
                  <Badge variant="brand" dot>
                    Active
                  </Badge>
                ) : (
                  <Badge variant="muted">Expired</Badge>
                ),
            },
            {
              key: "app",
              header: "App",
              render: (s) =>
                s.appVersion ? (
                  <span className="font-mono text-xs text-fg-subtle">
                    {s.appPlatform ?? "?"} · {s.appVersion}
                  </span>
                ) : (
                  <span className="text-xs text-fg-faint" title="Recorded from the next refresh">
                    not reported yet
                  </span>
                ),
            },
            { key: "created", header: "Signed in", render: (s) => formatDate(s.createdAt) },
            {
              key: "lastActive",
              header: "Last refresh",
              render: (s) =>
                s.rotatedAt ? (
                  <span title={formatDate(s.rotatedAt)}>{formatRelativeTime(s.rotatedAt)}</span>
                ) : (
                  "never"
                ),
            },
            {
              key: "expires",
              header: "Refresh expires",
              render: (s) => formatDate(s.refreshExpiresAt),
            },
            {
              key: "actions",
              header: "",
              render: (s) =>
                canAct && isSessionActive(s, now) ? (
                  <form
                    action={async () => {
                      "use server";
                      // Re-resolve the session at call time: render-time closures would let a
                      // revoked / demoted admin replay the encrypted bound args.
                      await runFormAction(
                        path,
                        async () => revokeUserSession(await getActionContext(), s.id, userId),
                        { success: withNoticeParam(path, "session_revoked") },
                      );
                    }}
                  >
                    <ConfirmSubmit
                      className="text-xs text-danger"
                      tone="danger"
                      message="Revoke this auth session? That device is signed out."
                      detail={unverifyWarning({ kind: "revokeSession", sessionId: s.id })}
                      confirmLabel="Revoke"
                      pendingLabel="Revoking…"
                    >
                      Revoke
                    </ConfirmSubmit>
                  </form>
                ) : null,
            },
          ]}
        />
      </SectionCard>

      <SectionCard
        title="Push tokens"
        description="One row per device. Time zone drives local-time broadcasts; older app builds don't send it."
      >
        <DataTable
          rows={detail.pushTokens}
          rowKey={(t) => String(t.id)}
          emptyMessage="No push tokens"
          columns={[
            {
              key: "platform",
              header: "Channel",
              render: (t) => <Badge variant="muted">{pushTokenKindLabel(t.platform)}</Badge>,
            },
            { key: "client", header: "Device OS", render: (t) => clientOsLabel(t.clientPlatform) },
            { key: "locale", header: "Locale", render: (t) => t.locale ?? "—" },
            { key: "timeZone", header: "Time zone", render: (t) => t.timeZone ?? "—" },
            { key: "created", header: "Registered", render: (t) => formatDate(t.createdAt) },
            {
              key: "updated",
              header: "Last re-registered",
              render: (t) =>
                t.updatedAt ? (
                  <span title={formatDate(t.updatedAt)}>{formatRelativeTime(t.updatedAt)}</span>
                ) : (
                  "—"
                ),
            },
            {
              key: "device",
              // push_tokens.deviceId holds sha256(device id).
              header: "Device (hash)",
              render: (t) => (
                <span className="font-mono text-xs">{displayStoredDeviceId(t.deviceId)}</span>
              ),
            },
          ]}
        />
        {canAct ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {detail.pushTokens.length > 0 ? (
              <form
                action={async () => {
                  "use server";
                  // Re-resolve the session at call time: render-time closures would let a
                  // revoked / demoted admin replay the encrypted bound args.
                  await runFormAction(
                    path,
                    async () => sendTestPushToUser(await getActionContext(), userId),
                    {
                      success: (stats) =>
                        withNoticeParam(path, "test_push", {
                          sent: stats.expoSent + stats.webSent,
                          failed: stats.failed,
                        }),
                    },
                  );
                }}
              >
                <ConfirmSubmit
                  message="Send a delivery-test push to every device on this account?"
                  confirmLabel="Send"
                  pendingLabel="Sending…"
                >
                  Send test push
                </ConfirmSubmit>
              </form>
            ) : null}
            {detail.pushTokens.length > 0 ? (
              <form
                action={async () => {
                  "use server";
                  // Re-resolve the session at call time: render-time closures would let a
                  // revoked / demoted admin replay the encrypted bound args.
                  await runFormAction(
                    path,
                    async () => clearUserPushTokens(await getActionContext(), userId),
                    { success: withNoticeParam(path, "tokens_cleared") },
                  );
                }}
              >
                <ConfirmSubmit
                  tone="danger"
                  message="Clear all push tokens for this user? Devices stop getting pushes until the app registers again."
                  detail={unverifyWarning({ kind: "clearPushTokens" })}
                  confirmLabel="Clear"
                  pendingLabel="Clearing…"
                >
                  Clear tokens
                </ConfirmSubmit>
              </form>
            ) : null}
            <form
              action={async () => {
                "use server";
                // Re-resolve the session at call time: render-time closures would let a
                // revoked / demoted admin replay the encrypted bound args.
                await runFormAction(
                  path,
                  async () => markAllNotificationsRead(await getActionContext(), userId),
                  { success: withNoticeParam(path, "notifications_read") },
                );
              }}
            >
              <ConfirmSubmit
                message="Mark all in-app notifications as read?"
                confirmLabel="Mark read"
                pendingLabel="Marking…"
              >
                Mark notifications read
              </ConfirmSubmit>
            </form>
          </div>
        ) : null}
      </SectionCard>

      {canAct && !closed ? (
        <section id="message" className="scroll-mt-24">
          <SectionCard
            title="Message this user"
            description="Adds a notice to this person's in-app inbox (kind “system”), optionally pushed to their devices. Audited without the message text."
          >
            <MessageUserForm
              pushDevices={detail.pushTokens.length}
              action={async (formData: FormData) => {
                "use server";
                // Re-resolve the session at call time: render-time closures would let a
                // revoked / demoted admin replay the encrypted bound args.
                await runFormAction(
                  path,
                  async () =>
                    messageUser(await getActionContext(), userId, {
                      title: formData.get("title"),
                      body: formData.get("body"),
                      href: formData.get("href"),
                      push: formData.get("push"),
                    }),
                  {
                    success: (result) =>
                      result.pushed
                        ? withNoticeParam(path, "message_pushed", {
                            sent: result.sent,
                            failed: result.failed,
                          })
                        : withNoticeParam(path, "message_sent"),
                  },
                );
              }}
            />
          </SectionCard>
        </section>
      ) : null}

      <SectionCard title="Recent in-app notifications">
        <DataTable
          rows={detail.notifications}
          rowKey={(n) => String(n.id)}
          emptyMessage="No notifications"
          columns={[
            { key: "kind", header: "Kind", render: (n) => n.kind },
            { key: "title", header: "Title", render: (n) => n.title },
            { key: "created", header: "Created", render: (n) => formatDate(n.createdAt) },
            { key: "read", header: "Read", render: (n) => (n.readAt ? formatDate(n.readAt) : "—") },
          ]}
        />
      </SectionCard>
    </PageShell>
  );
}
