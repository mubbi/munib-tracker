/**
 * runFormAction against the real `next/navigation` (no mock): Next's own
 * redirect / notFound control-flow errors must pass through `unstable_rethrow`
 * untouched, even when they look nothing like an expected action error.
 */
import { notFound, redirect } from "next/navigation";
import { describe, expect, it } from "vitest";
import { AdminActionValidationError } from "./action-errors";
import { runFormAction } from "./form-action";

/** Next encodes the target of a redirect in the error's `digest`. */
function digestOf(error: unknown): string {
  return String((error as { digest?: unknown }).digest ?? "");
}

async function caught(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error("expected the action to throw");
}

describe("runFormAction with real Next control flow", () => {
  it("lets a redirect thrown by the task through unchanged", async () => {
    let thrown: unknown;
    const error = await caught(
      runFormAction("/media", async () => {
        try {
          redirect("/login");
        } catch (e) {
          thrown = e;
          throw e;
        }
      }),
    );
    expect(error).toBe(thrown);
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;\w+;\/login;/);
  });

  it("lets notFound() through unchanged (never turned into ?error=)", async () => {
    const error = await caught(
      runFormAction("/reports/x", async () => {
        notFound();
      }),
    );
    expect(digestOf(error)).toMatch(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    expect(digestOf(error)).not.toContain("error=");
  });

  it("turns an expected error into a real Next redirect to ?error=<code>", async () => {
    const error = await caught(
      runFormAction("/versions?edit=ios", async () => {
        throw new AdminActionValidationError("bad", "invalid_version");
      }),
    );
    expect(digestOf(error)).toMatch(
      /^NEXT_REDIRECT;\w+;\/versions\?edit=ios&error=invalid_version;/,
    );
  });

  it("rethrows an unexpected error that is not Next control flow", async () => {
    const boom = new Error("db down");
    await expect(runFormAction("/media", async () => Promise.reject(boom))).rejects.toBe(boom);
  });
});
