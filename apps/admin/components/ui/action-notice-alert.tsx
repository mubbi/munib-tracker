import { resolveActionNotice } from "@/lib/action-notices";
import { Alert } from "./alert";

type NoticeParams = {
  done?: string | string[];
  sent?: string | string[];
  failed?: string | string[];
  error?: string | string[];
};

/**
 * Banner for an inline form action's `?done=<code>` redirect (see
 * `lib/action-notices.ts`). Hidden while an `?error=` is showing, and only
 * fixed messages render — arbitrary text in the URL is never echoed.
 */
export function ActionNoticeAlert({
  params,
  className = "mb-4",
}: {
  params: NoticeParams;
  className?: string;
}) {
  if (params.error) return null;
  const notice = resolveActionNotice(params);
  if (!notice) return null;
  return (
    <Alert variant={notice.tone} className={className}>
      {notice.message}
    </Alert>
  );
}
