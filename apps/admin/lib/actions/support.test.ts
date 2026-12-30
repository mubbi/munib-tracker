import { describe, expect, it, vi } from "vitest";
import { ADMIN_NOTES_MAX, normalizeAdminNotes } from "./notes";
import { parseAdminEmail, upsertAppVersion } from "./support";

vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

describe("parseAdminEmail", () => {
  it("normalises a valid address (the audit target uses the same value)", () => {
    expect(parseAdminEmail("  Ops.Lead@Example.COM ")).toBe("ops.lead@example.com");
  });

  it.each(["", "   ", "not-an-email", "a@", "@example.com", "a b@example.com"])(
    "rejects %j server-side",
    (raw) => {
      expect(() => parseAdminEmail(raw)).toThrow(
        expect.objectContaining({ code: "invalid_email" }),
      );
    },
  );
});

describe("normalizeAdminNotes", () => {
  it("caps notes and stores blank notes as null", () => {
    expect(normalizeAdminNotes("x".repeat(ADMIN_NOTES_MAX + 500))).toHaveLength(ADMIN_NOTES_MAX);
    expect(normalizeAdminNotes("   ")).toBeNull();
    expect(normalizeAdminNotes(undefined)).toBeNull();
    expect(normalizeAdminNotes(" keep ")).toBe("keep");
  });
});

describe("upsertAppVersion", () => {
  const ctx = { sessionId: 1, adminUserId: 1, email: "ops@example.com", role: "ops" as const };

  it("rejects an inverted gate before touching the database", async () => {
    const { getDb } = await import("@/lib/db");
    await expect(
      upsertAppVersion(ctx, {
        platform: "ios",
        latestVersion: "1.8.4",
        minSoftVersion: "1.8.0",
        minHardVersion: "2.0.0",
      }),
    ).rejects.toMatchObject({ code: "invalid_version_order" });
    expect(getDb).not.toHaveBeenCalled();
  });
});

describe("upsertAppVersion platforms", () => {
  const ctx = { sessionId: 1, adminUserId: 1, email: "ops@example.com", role: "ops" as const };
  const gate = { latestVersion: "1.8.4", minSoftVersion: "1.8.0", minHardVersion: "1.5.0" };

  it.each(["wear", "watchos", "tv"])("rejects the non-gated platform %j", async (platform) => {
    await expect(upsertAppVersion(ctx, { platform, ...gate })).rejects.toMatchObject({
      code: "invalid_platform",
    });
  });

  it.each(["tvos", "android-tv", "fire-tv"])(
    "rejects a web store URL on the TV row %s",
    async (platform) => {
      const { getDb } = await import("@/lib/db");
      await expect(
        upsertAppVersion(ctx, {
          platform,
          ...gate,
          storeUrl: "https://apps.apple.com/app/id1",
        }),
      ).rejects.toMatchObject({ code: "invalid_store_url" });
      expect(getDb).not.toHaveBeenCalled();
    },
  );
});
