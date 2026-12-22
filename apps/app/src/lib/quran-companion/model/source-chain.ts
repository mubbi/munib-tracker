import { PracticeError } from "../error-codes";
import type { PracticeErrorCode } from "../types";
import { STALLED_MESSAGE } from "./stall-watchdog";

/**
 * Download one pinned listener file from its sources in order (D91): admin
 * sources, the bundled source, then pinned mirrors. A source that fails for any
 * reason — HTTP error, network error, bytes that don't match the pin — is skipped
 * for the next one. Only a cancel or a full disk stops at once, because no other
 * source can fix them.
 *
 * When every source fails, one code sums up why:
 * - all network errors → `no-connection` (offline; the resume marker applies),
 * - all 404 / 410 → `model-unavailable` (the files are gone everywhere we know),
 * - any network error otherwise → `no-connection` (worth trying again later),
 * - any bad bytes → `checksum-mismatch`, else `download-failed`.
 *
 * A source that stops sending bytes for `MODEL_STALL_TIMEOUT_MS` is cancelled by
 * the store and counts as a network error (`stall-watchdog.ts`), so one hung host
 * can't block the hosts after it.
 *
 * The error message lists `host status` per source for Sentry (hosts only, never
 * a path or query, and never anything about the user).
 */

const STOP_CODES: ReadonlySet<PracticeErrorCode> = new Set([
  "download-cancelled",
  "not-enough-space",
]);
const GONE_STATUSES: ReadonlySet<number> = new Set([404, 410]);

function hostOf(url: string): string {
  if (url.startsWith("/")) return "same-origin";
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

function summarize(failures: PracticeError[]): PracticeErrorCode {
  const codes = failures.map((f) => f.code);
  if (codes.every((c) => c === "no-connection")) return "no-connection";
  if (failures.every((f) => f.httpStatus != null && GONE_STATUSES.has(f.httpStatus))) {
    return "model-unavailable";
  }
  if (codes.includes("no-connection")) return "no-connection";
  if (codes.includes("checksum-mismatch")) return "checksum-mismatch";
  return "download-failed";
}

export async function fetchFromSources<T>(
  sources: readonly string[],
  fetchOne: (url: string) => Promise<T>,
): Promise<T> {
  const failures: PracticeError[] = [];
  const notes: string[] = [];
  for (const url of sources) {
    try {
      return await fetchOne(url);
    } catch (error) {
      const failure =
        error instanceof PracticeError
          ? error
          : new PracticeError("download-failed", (error as Error)?.message);
      if (STOP_CODES.has(failure.code)) throw failure;
      failures.push(failure);
      const why =
        failure.httpStatus ??
        (failure.message === STALLED_MESSAGE ? STALLED_MESSAGE : failure.code);
      notes.push(`${hostOf(url)} ${why}`);
    }
  }
  if (failures.length === 0) throw new PracticeError("model-unavailable", "no sources");
  throw new PracticeError(summarize(failures), `sources: ${notes.join("; ")}`);
}
