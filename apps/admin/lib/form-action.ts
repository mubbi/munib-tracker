import "server-only";
import { redirect, unstable_rethrow } from "next/navigation";
import { actionErrorCode } from "./action-errors";

/** `path` with `?error=<code>` (replacing any existing `error` param). */
export function withErrorParam(path: string, code: string): string {
  const [base, query = ""] = path.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("error", code);
  return `${base}?${params.toString()}`;
}

/**
 * Body for an inline `<form action>` closure. Expected action errors redirect
 * back to `path` with a fixed `?error=` code (rendered by `<ActionErrorAlert>`);
 * Next control flow (redirect / notFound) and unexpected errors are rethrown so
 * they still reach the segment error boundary.
 */
export async function runFormAction(path: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    unstable_rethrow(error);
    const code = actionErrorCode(error);
    if (!code) throw error;
    redirect(withErrorParam(path, code));
  }
}
