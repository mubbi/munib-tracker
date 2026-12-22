export const dynamic = "force-dynamic";

import { APP_NAME } from "@munib-tracker/shared/constants/branding";
import { Mail } from "lucide-react";
import { notFound } from "next/navigation";
import { CannedReplyPicker } from "@/components/support/canned-reply-picker";
import { CopyButton } from "@/components/support/copy-button";
import { ActionErrorAlert } from "@/components/ui/action-error-alert";
import { ActionNoticeAlert } from "@/components/ui/action-notice-alert";
import { ADMIN_LINK_CLASS, AdminLink } from "@/components/ui/admin-link";
import { Badge } from "@/components/ui/badge";
import { DescriptionList } from "@/components/ui/description-list";
import { Select, Textarea } from "@/components/ui/input";
import { DataTable, PageShell, SectionCard } from "@/components/ui/shell";
import { SubmitButton } from "@/components/ui/submit-button";
import { withNoticeParam } from "@/lib/action-notices";
import { triageContactMessage } from "@/lib/actions/contact-messages";
import { getActionContext, requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { contactMessageStatusVariant, humanizeEnum } from "@/lib/display";
import { runFormAction } from "@/lib/form-action";
import { canPerformSupportActions } from "@/lib/permissions";
import { auditPersonalDataAccess } from "@/lib/pii-audit";
import { identityViewEvent } from "@/lib/pii-audit-core";
import { listCannedReplies } from "@/lib/queries/admin";
import {
  CONTACT_MESSAGE_STATUSES,
  getContactMessage,
  getNextOpenContactMessageId,
  listOtherContactMessagesFrom,
} from "@/lib/queries/contact-messages";
import { mailtoReplyHref, truncateText } from "@/lib/support-inbox";
import { formatDate } from "@/lib/utils";

type ContactMessageDetailProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; done?: string }>;
};

export default async function ContactMessageDetailPage({
  params,
  searchParams,
}: ContactMessageDetailProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/contact-messages");
  const canTriage = canPerformSupportActions(session.role);
  const [{ id }, query] = await Promise.all([params, searchParams]);
  // Canned replies only depend on the role — load them alongside the message.
  const [message, canned] = await Promise.all([
    getContactMessage(id),
    canTriage ? listCannedReplies() : Promise.resolve([]),
  ]);
  if (!message) notFound();
  const [others] = await Promise.all([
    listOtherContactMessagesFrom(message.email, message.id),
    // The module is support / super_admin only and always shows the sender's name and email.
    auditPersonalDataAccess(
      session,
      identityViewEvent(session.role, {
        action: "view_contact_message",
        targetType: "contact_message",
        targetId: message.id,
      }),
    ),
  ]);
  const replyHref = mailtoReplyHref(message.email, `Re: your message to ${APP_NAME}`);
  const detailPath = `/contact-messages/${message.id}`;

  return (
    <PageShell
      title={`Contact ${message.id.slice(0, 8)}…`}
      moduleLabel="14"
      icon={<Mail className="h-5 w-5" />}
      description="View the submission and add internal notes for context or reminders."
      actions={
        <AdminLink href="/contact-messages?status=new" className="text-sm">
          ← New messages
        </AdminLink>
      }
    >
      <ActionErrorAlert error={query.error} />
      <ActionNoticeAlert params={query} />
      <SectionCard
        title="Details"
        action={
          replyHref ? (
            <a href={replyHref} className={`${ADMIN_LINK_CLASS} text-sm`}>
              Reply by email →
            </a>
          ) : null
        }
      >
        <DescriptionList
          items={[
            {
              term: "Status",
              description: (
                <Badge variant={contactMessageStatusVariant(message.status)} dot>
                  {humanizeEnum(message.status)}
                </Badge>
              ),
            },
            { term: "Name", description: message.name },
            {
              term: "Email",
              description: (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="break-all">{message.email}</span>
                  <CopyButton text={message.email} />
                </span>
              ),
            },
            { term: "Received", description: formatDate(message.createdAt) },
            { term: "Updated", description: formatDate(message.updatedAt) },
            { term: "IP", description: message.ipAddress ?? "—" },
            {
              term: "User agent",
              description: (
                <span className="break-all font-mono text-xs">{message.userAgent ?? "—"}</span>
              ),
            },
            {
              term: "Message",
              description: (
                <p className="whitespace-pre-wrap break-words text-sm">{message.message}</p>
              ),
            },
            {
              term: "Admin notes",
              description: message.adminNotes?.trim() ? (
                <p className="whitespace-pre-wrap break-words text-sm">{message.adminNotes}</p>
              ) : (
                "—"
              ),
            },
          ]}
        />
      </SectionCard>

      {canTriage ? (
        <SectionCard title="Triage & notes">
          <form
            className="flex flex-col gap-3"
            action={async (formData) => {
              "use server";
              const goNext = formData.get("next") === "1";
              await runFormAction(
                detailPath,
                async () => {
                  await triageContactMessage(await getActionContext(), {
                    id: message.id,
                    status: String(formData.get("status") ?? ""),
                    adminNotes: String(formData.get("adminNotes") ?? ""),
                  });
                  if (!goNext) return withNoticeParam(detailPath, "message_saved");
                  const nextId = await getNextOpenContactMessageId(message.id);
                  return nextId
                    ? withNoticeParam(`/contact-messages/${nextId}`, "message_saved")
                    : withNoticeParam("/contact-messages?status=new", "queue_empty");
                },
                { success: (path) => path },
              );
            }}
          >
            {/* biome-ignore lint/a11y/noLabelWithoutControl: Select is a native <select> via component */}
            <label className="text-sm">
              Status
              <Select name="status" defaultValue={message.status} className="mt-1 w-full">
                {CONTACT_MESSAGE_STATUSES.map((s) => (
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
                defaultValue={message.adminNotes ?? ""}
                rows={4}
                className="mt-1 w-full"
                placeholder="Context, follow-ups, reminders…"
              />
            </label>
            <div className="flex flex-wrap justify-end gap-2">
              <SubmitButton variant="secondary" size="sm">
                Save
              </SubmitButton>
              <SubmitButton size="sm" name="next" value="1">
                Save &amp; next new
              </SubmitButton>
            </div>
          </form>
        </SectionCard>
      ) : null}

      {canTriage ? <CannedReplyPicker replies={canned} tags={["contact", "email"]} /> : null}

      <SectionCard
        title="Other messages from this sender"
        description="Same email address (newest first, up to 10)."
      >
        <DataTable
          rows={others}
          rowKey={(row) => row.id}
          emptyMessage="No other messages from this address"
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
              key: "message",
              header: "Message",
              render: (row) => (
                <AdminLink href={`/contact-messages/${row.id}`} className="text-sm">
                  {truncateText(row.message, 100)}
                </AdminLink>
              ),
            },
            { key: "created", header: "Received", render: (row) => formatDate(row.createdAt) },
          ]}
        />
      </SectionCard>
    </PageShell>
  );
}
