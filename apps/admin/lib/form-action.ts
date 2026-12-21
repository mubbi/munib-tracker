import "server-only";
import { redirect, unstable_rethrow } from "next/navigation";
import { actionErrorCode } from "./action-errors";

/** `path` with `?error=<code>` (replacing any existing `error` param). */
export function withErrorParam(path: string, code: string): string {
  const [base, query = ""] = path.split("?", 2);
  const params = new URLSearchParams(query);
  // A success notice from an earlier action must not sit next to this error.
  for (const key of ["done", "sent", "failed"]) params.delete(key);
  params.set("error", code);
  return `${base}?${params.toString()}`;
}

/**
 * Body for an inline `<form action>` closure. Expected action errors redirect
 * back to `path` with a fixed `?error=` code (rendered by `<ActionErrorAlert>`);
 * Next control flow (redirect / notFound) and unexpected errors are rethrown so
 * they still reach the segment error boundary. With `success`, a completed task
 * redirects there (outside the try, so the redirect is never mistaken for an error).
 */
export async function runFormAction<T>(
  path: string,
  task: () => Promise<T>,
  options?: { success?: string | ((result: T) => string) },
): Promise<void> {
  let result: T;
  try {
    result = await task();
  } catch (error) {
    unstable_rethrow(error);
    const code = actionErrorCode(error);
    if (!code) throw error;
    redirect(withErrorParam(path, code));
  }
  const success = options?.success;
  if (success) redirect(typeof success === "function" ? success(result) : success);
}
