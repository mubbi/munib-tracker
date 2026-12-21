import { Field } from "@/components/ui/field";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { ScreenLinkSelect } from "@/components/users/screen-link-select";
import {
  USER_MESSAGE_BODY_MAX,
  USER_MESSAGE_LINKS,
  USER_MESSAGE_TITLE_MAX,
} from "@/lib/user-messaging";

/**
 * Compose form for "Message this user". The server action is passed in by the
 * page (an inline closure that re-resolves the admin session at call time).
 */
export function MessageUserForm({
  action,
  pushDevices,
}: {
  action: (formData: FormData) => Promise<void>;
  /** Registered push devices — the push option is hidden when there are none. */
  pushDevices: number;
}) {
  return (
    <form action={action} className="space-y-4">
      <Field label="Title" required hint={`Up to ${USER_MESSAGE_TITLE_MAX} characters.`}>
        <Input name="title" required maxLength={USER_MESSAGE_TITLE_MAX} autoComplete="off" />
      </Field>
      <Field
        label="Message"
        required
        hint={`Up to ${USER_MESSAGE_BODY_MAX} characters. The inbox shows it all; a push banner shows the start.`}
      >
        <Textarea name="body" required rows={4} maxLength={USER_MESSAGE_BODY_MAX} />
      </Field>
      <Field
        label="Opens"
        hint="Screen the message opens when tapped (allowlisted app screens only)."
      >
        <ScreenLinkSelect name="href" options={USER_MESSAGE_LINKS} />
      </Field>
      {pushDevices > 0 ? (
        <Checkbox
          name="push"
          value="on"
          label={`Also send a push to ${pushDevices} registered device${pushDevices === 1 ? "" : "s"}`}
        />
      ) : (
        <p className="text-xs text-fg-subtle">
          No push devices registered — the message waits in the in-app inbox.
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton pendingLabel="Sending…">Send message</SubmitButton>
      </div>
    </form>
  );
}
