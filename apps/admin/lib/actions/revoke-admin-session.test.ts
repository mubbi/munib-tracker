import { beforeEach, describe, expect, it, vi } from "vitest";

const writeAuditLog = vi.fn(async () => 1);
let deletedRows: { adminUserId: number }[] = [];
const ownerRows = [{ email: "owner@example.com" }];

// Minimal transaction double: delete…returning and select…limit resolve to the fixtures.
const tx = {
  delete: () => ({ where: () => ({ returning: async () => deletedRows }) }),
  select: () => ({ from: () => ({ where: () => ({ limit: async () => ownerRows }) }) }),
};
const transaction = vi.fn(async (work: (t: typeof tx) => Promise<unknown>) => work(tx));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({ transaction }) }));
vi.mock("@/lib/audit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit")>()),
  writeAuditLog: (...args: unknown[]) => writeAuditLog(...(args as [])),
}));

const { revokeAdminSession } = await import("./support");

const ctx = {
  sessionId: 1,
  adminUserId: 1,
  email: "root@example.com",
  role: "super_admin" as const,
};

describe("revokeAdminSession", () => {
  beforeEach(() => {
    writeAuditLog.mockClear();
    transaction.mockClear();
  });

  it("records whose session was revoked in the audit metadata", async () => {
    deletedRows = [{ adminUserId: 42 }];
    await revokeAdminSession(ctx, 7);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "revoke_admin_session",
        targetType: "admin_session",
        targetId: "7",
        metadata: { adminUserId: 42, adminEmail: "owner@example.com" },
      }),
      tx,
    );
  });

  it("writes no audit row for a session that no longer exists", async () => {
    deletedRows = [];
    await expect(revokeAdminSession(ctx, 7)).rejects.toMatchObject({ code: "not_found" });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects the invalid id %s before the database", async (id) => {
    await expect(revokeAdminSession(ctx, id)).rejects.toMatchObject({ code: "not_found" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("is super_admin only", async () => {
    await expect(revokeAdminSession({ ...ctx, role: "ops" }, 7)).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
