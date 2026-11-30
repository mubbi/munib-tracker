import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/csrf", () => ({ rejectCrossOrigin: () => null }));
vi.mock("@/lib/audit", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  SESSION_COOKIE: "mt_admin_session",
  getSession: vi.fn(async () => null),
  revokeSession: vi.fn(),
}));

/** getAdminEnv() memoises outside development — load fresh modules per case. */
async function signOut(adminUrl: string | undefined) {
  vi.stubEnv("ADMIN_URL", adminUrl);
  vi.resetModules();
  const { POST } = await import("@/app/api/auth/signout/route");
  return POST(new Request("https://admin.munibtracker.app/api/auth/signout", { method: "POST" }));
}

describe("POST /api/auth/signout", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redirects to the resolved admin origin when ADMIN_URL is unset (never localhost)", async () => {
    const response = await signOut(undefined);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://admin.munibtracker.app/login");
  });

  it("uses ADMIN_URL when set", async () => {
    const response = await signOut("http://localhost:3002");
    expect(response.headers.get("location")).toBe("http://localhost:3002/login");
  });
});
