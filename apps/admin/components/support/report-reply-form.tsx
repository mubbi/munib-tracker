import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  REPORT_REPLY_MAX,
  REPORT_REPLY_TITLE_DEFAULT,
  REPORT_REPLY_TITLE_MAX,
} from "@/lib/report-reply";

/**
 * Reply to the reporter (D84). Sends to their in-app inbox (opens My reports)
 * and is shown on My reports by app builds from Dec 2026. Re-sending replaces
 * the stored reply and adds a new inbox message, so it asks first.
 */
export function ReportReplyForm({
  action,
  existingReply,
  pushDevices,
}: {
  action: (formData: FormData) => Promise<void>;
  existingReply: string | null;
  pushDevices: number;
}) {
  return (
    <form action={action} className="space-y-4">
      <Field label="Inbox title" hint={`Up to ${REPORT_REPLY_TITLE_MAX} characters.`}>
        <Input
          name="title"
          maxLength={REPORT_REPLY_TITLE_MAX}
          defaultValue={REPORT_REPLY_TITLE_DEFAULT}
          autoComplete="off"
        />
      </Field>
      <Field
        label="Reply"
        required
        hint={`Up to ${REPORT_REPLY_MAX.toLocaleString("en-US")} characters, shown as written (no translation). Paste a canned reply below if one fits.`}
      >
        <Textarea
          name="reply"
          required
          rows={5}
          maxLength={REPORT_REPLY_MAX}
          defaultValue={existingReply ?? ""}
        />
      </Field>
      {pushDevices > 0 ? (
        <Checkbox
          name="push"
          value="on"
          label={`Also send a push to ${pushDevices} registered device${pushDevices === 1 ? "" : "s"}`}
        />
      ) : (
        <p className="text-xs text-fg-subtle">
          No push devices registered — the reply waits in the in-app inbox.
        </p>
      )}
      <div className="flex justify-end">
        {existingReply ? (
          <ConfirmSubmit
            variant="primary"
            size="sm"
            title="Send the reply again"
            message="Replace the stored reply and send it to the reporter's inbox again? They'll get a second message."
            confirmLabel="Replace & send"
          >
            Replace &amp; send again
          </ConfirmSubmit>
        ) : (
          <SubmitButton size="sm" pendingLabel="Sending…">
            Send reply
          </SubmitButton>
        )}
      </div>
    </form>
  );
}
