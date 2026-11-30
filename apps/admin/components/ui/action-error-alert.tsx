import { resolveActionErrorMessage } from "@/lib/action-errors";
import { Alert } from "./alert";

/**
 * Banner for an inline form action's `?error=<code>` redirect. Only fixed,
 * known messages render — arbitrary text in the URL is never echoed.
 */
export function ActionErrorAlert({
  error,
  className = "mb-4",
}: {
  error: string | string[] | undefined;
  className?: string;
}) {
  const message = resolveActionErrorMessage(error);
  if (!message) return null;
  return (
    <Alert variant="error" className={className}>
      {message}
    </Alert>
  );
}
