import type { AdminRole } from "@munib-tracker/db/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ActionContext,
  assertAuthenticated,
  assertBroadcastActions,
  assertManageAdmins,
  assertModerateReports,
  assertOpsActions,
  assertSupportActions,
  assertUserDataAccess,
} from "./action-guards";
import { getActionContext, getRequestMeta, requirePageSession } from "./guards";
import { assertModuleAccess, getModuleForPath } from "./module-guard";
import { getSession } from "./session";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super("NEXT_REDIRECT");
  }
}

const req = vi.hoisted(() => ({ headers: {} as Record<string, string> }));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(req.headers) }));
vi.mock("./session", () => ({ getSession: vi.fn() }));

const SESSION = { sessionId: 9, adminUserId: 2, email: "s@example.com", role: "support" as const };

beforeEach(() => {
  req.headers = {};
  vi.mocked(getSession).mockReset();
});

describe("requirePageSession / getActionContext", () => {
  it("redirects to /login without a session", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    await expect(requirePageSession()).rejects.toMatchObject({ url: "/login" });
    await expect(getActionContext()).rejects.toMatchObject({ url: "/login" });
  });

  it("returns the session and adds the client IP for actions", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION);
    // The client-supplied first hop is ignored; the nearest proxy's last hop is used.
    req.headers = { "x-forwarded-for": " 6.6.6.6 , 198.51.100.1 ", "user-agent": "UA/1" };
    await expect(requirePageSession()).resolves.toEqual(SESSION);
    await expect(getActionContext()).resolves.toEqual({ ...SESSION, ipAddress: "198.51.100.1" });
  });
});

describe("getRequestMeta", () => {
  it("prefers x-real-ip, then the last x-forwarded-for hop — never the spoofable first hop", async () => {
    req.headers = { "x-forwarded-for": "203.0.113.5, 10.0.0.1", "x-real-ip": "192.0.2.1" };
    await expect(getRequestMeta()).resolves.toEqual({
      ipAddress: "192.0.2.1",
      userAgent: undefined,
    });
    req.headers = { "x-forwarded-for": "203.0.113.5, 10.0.0.1" };
    await expect(getRequestMeta()).resolves.toEqual({
      ipAddress: "10.0.0.1",
      userAgent: undefined,
    });
    req.headers = { "x-real-ip": "192.0.2.1", "user-agent": "UA" };
    await expect(getRequestMeta()).resolves.toEqual({ ipAddress: "192.0.2.1", userAgent: "UA" });
  });

  it("leaves both undefined when the request carries neither", async () => {
    await expect(getRequestMeta()).resolves.toEqual({ ipAddress: undefined, userAgent: undefined });
  });
});

describe("assertModuleAccess / getModuleForPath", () => {
  it("redirects a role to /dashboard for a module it cannot open, including sub-paths", () => {
    expect(() => assertModuleAccess("ops", "/administration")).toThrow(RedirectSignal);
    expect(() => assertModuleAccess("analytics", "/users/123")).toThrow(
      expect.objectContaining({ url: "/dashboard" }),
    );
  });

  it("allows permitted modules and paths that are no module at all", () => {
    expect(() => assertModuleAccess("support", "/users/abc")).not.toThrow();
    expect(() => assertModuleAccess("analytics", "/dashboard")).not.toThrow();
    expect(() => assertModuleAccess("analytics", "/login")).not.toThrow();
  });

  it("does not treat a prefix-sharing path as the module", () => {
    // "/usersettings" is not "/users" or a sub-path of it.
    expect(getModuleForPath("/usersettings")).toBeUndefined();
    expect(() => assertModuleAccess("analytics", "/usersettings")).not.toThrow();
    expect(getModuleForPath("/users/1/sessions")?.module).toBe("2");
    expect(getModuleForPath("/platform")?.href).toBe("/platform");
  });
});

describe("action guards", () => {
  const ctx = (role: AdminRole, over: Partial<ActionContext> = {}): ActionContext => ({
    sessionId: 1,
    adminUserId: 1,
    email: "a@example.com",
    role,
    ...over,
  });

  it("assertAuthenticated rejects a context missing id, email or role", () => {
    expect(() => assertAuthenticated(ctx("support"))).not.toThrow();
    for (const broken of [
      ctx("support", { adminUserId: 0 }),
      ctx("support", { email: "" }),
      ctx("support", { role: "" as AdminRole }),
    ]) {
      expect(() => assertAuthenticated(broken)).toThrow(
        expect.objectContaining({ name: "AdminActionForbiddenError", message: "Unauthorized" }),
      );
    }
  });

  const ROLES: AdminRole[] = ["super_admin", "support", "ops", "content", "analytics"];
  const MATRIX: [string, (c: ActionContext) => void, AdminRole[]][] = [
    ["assertSupportActions", assertSupportActions, ["super_admin", "support"]],
    ["assertManageAdmins", assertManageAdmins, ["super_admin"]],
    ["assertOpsActions", assertOpsActions, ["super_admin", "ops"]],
    ["assertModerateReports", assertModerateReports, ["super_admin", "support", "content"]],
    ["assertBroadcastActions", assertBroadcastActions, ["super_admin", "ops", "content"]],
    ["assertUserDataAccess", (c) => assertUserDataAccess(c.role), ["super_admin", "support"]],
  ];

  it.each(MATRIX)("%s allows exactly its roles", (_name, guard, allowed) => {
    for (const role of ROLES) {
      if (allowed.includes(role)) {
        expect(() => guard(ctx(role)), role).not.toThrow();
      } else {
        expect(() => guard(ctx(role)), role).toThrow(
          expect.objectContaining({ code: "forbidden" }),
        );
      }
    }
  });

  it("role guards also reject an unauthenticated context first", () => {
    expect(() => assertOpsActions(ctx("super_admin", { adminUserId: 0 }))).toThrow("Unauthorized");
    expect(() => assertSupportActions(ctx("super_admin", { email: "" }))).toThrow("Unauthorized");
  });
});
