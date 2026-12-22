import { describe, expect, it, vi } from "vitest";
import { AdminActionForbiddenError } from "./action-errors";
import { runFormAction, withErrorParam } from "./form-action";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super("NEXT_REDIRECT");
  }
}

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof RedirectSignal) throw error;
  },
}));

describe("runFormAction", () => {
  it("redirects to the success path once the task completes", async () => {
    const run = runFormAction("/media", async () => 3, {
      success: (deleted) => `/media?done=media_deleted&n=${deleted}`,
    });
    await expect(run).rejects.toMatchObject({ url: "/media?done=media_deleted&n=3" });
  });

  it("redirects to a fixed success path string", async () => {
    const run = runFormAction("/media", async () => 3, { success: "/media?done=media_deleted" });
    await expect(run).rejects.toMatchObject({ url: "/media?done=media_deleted" });
  });

  it("does not redirect on success without a success path", async () => {
    await expect(runFormAction("/media", async () => undefined)).resolves.toBeUndefined();
  });

  it("an error replaces a stale success notice", () => {
    expect(withErrorParam("/users/a?done=saved&sent=1&failed=0", "forbidden")).toBe(
      "/users/a?error=forbidden",
    );
  });

  it("redirects an expected error to ?error=<code>", async () => {
    const run = runFormAction("/administration", async () => {
      throw new AdminActionForbiddenError("Cannot demote the last", "last_super_admin");
    });
    await expect(run).rejects.toMatchObject({ url: "/administration?error=last_super_admin" });
  });

  it("keeps existing query params and replaces a previous error", () => {
    expect(withErrorParam("/versions?edit=ios&error=old", "invalid_version")).toBe(
      "/versions?edit=ios&error=invalid_version",
    );
  });

  it("rethrows unexpected errors to the error boundary", async () => {
    const boom = new Error("db down");
    await expect(runFormAction("/media", async () => Promise.reject(boom))).rejects.toBe(boom);
  });

  it("lets Next redirects (e.g. to /login) through untouched", async () => {
    const run = runFormAction("/media", async () => {
      throw new RedirectSignal("/login");
    });
    await expect(run).rejects.toMatchObject({ url: "/login" });
  });

  it("resolves when the task succeeds", async () => {
    await expect(runFormAction("/media", async () => "ok")).resolves.toBeUndefined();
  });
});
