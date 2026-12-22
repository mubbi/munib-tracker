import { beforeAll, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const runBroadcastWithinBudget = vi.fn();

vi.mock("@/lib/auth/csrf", () => ({ rejectCrossOrigin: () => null }));
vi.mock("@/lib/audit", () => ({ auditEntry: vi.fn(), writeAuditLog: vi.fn(async () => 1) }));
vi.mock("@/lib/auth/session", () => ({ getSession: () => getSession() }));
vi.mock("@/lib/auth/guards", () => ({ getRequestMeta: async () => ({}) }));
class BroadcastBatchError extends Error {}

vi.mock("@/lib/notifications/broadcastProcessor", () => ({
  BroadcastBatchError,
  describeBroadcastError: () => "error",
  runBroadcastWithinBudget: (...args: unknown[]) => runBroadcastWithinBudget(...args),
}));

type ProcessRoute = typeof import("@/app/api/broadcasts/[id]/process/route");
let route: ProcessRoute;

beforeAll(async () => {
  route = await import("@/app/api/broadcasts/[id]/process/route");
}, 60_000);

function post(id = "7") {
  return route.POST(
    new Request(`https://admin.munibtracker.app/api/broadcasts/${id}/process`, { method: "POST" }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/broadcasts/[id]/process auth", () => {
  it("answers 401 JSON (not a redirect) without a session", async () => {
    getSession.mockResolvedValueOnce(null);
    const response = await post();
    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(runBroadcastWithinBudget).not.toHaveBeenCalled();
  });

  it("answers 403 JSON for a role that cannot send broadcasts", async () => {
    getSession.mockResolvedValueOnce({
      sessionId: 1,
      adminUserId: 2,
      email: "support@example.com",
      role: "support",
    });
    const response = await post();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden" });
    expect(runBroadcastWithinBudget).not.toHaveBeenCalled();
  });

  it("returns the stored batch failure reason, but never an unexpected error's text", async () => {
    const admin = { sessionId: 1, adminUserId: 2, email: "ops@example.com", role: "ops" };
    getSession.mockResolvedValue(admin);
    runBroadcastWithinBudget.mockRejectedValueOnce(
      new BroadcastBatchError("Error: push provider timed out"),
    );
    const failed = await post();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({
      error: "Broadcast processing failed — Error: push provider timed out",
    });

    runBroadcastWithinBudget.mockRejectedValueOnce(new Error("password=secret"));
    expect(await (await post()).json()).toEqual({ error: "Broadcast processing failed" });
  });
});
