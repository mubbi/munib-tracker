import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/csrf", () => ({ rejectCrossOrigin: () => null }));
vi.mock("@/lib/audit", () => ({ writeAuditLog: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  SESSION_COOKIE: "mt_admin_session",
  getSession: vi.fn(async () => null),
  revokeSession: vi.fn(),
}));

type SignOutRoute = typeof import("@/app/api/auth/signout/route");

/**
 * The route (and `next/server` behind it) is imported once: re-importing it per case after
 * `vi.resetModules()` cost several seconds cold and timed out under parallel test load.
 * `getAdminEnv()` memoises outside development, so each case runs with NODE_ENV=development,
 * which makes it re-read `ADMIN_URL` on every call.
 */
let route: SignOutRoute;

beforeAll(async () => {
  route = await import("@/app/api/auth/signout/route");
}, 60_000);

function signOut(adminUrl: string | undefined) {
  vi.stubEnv("ADMIN_URL", adminUrl);
  return route.POST(
    new Request("https://admin.munibtracker.app/api/auth/signout", { method: "POST" }),
  );
}

describe("POST /api/auth/signout", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
  });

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
