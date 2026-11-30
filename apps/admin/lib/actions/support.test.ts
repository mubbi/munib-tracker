import { describe, expect, it, vi } from "vitest";
import { ADMIN_NOTES_MAX, normalizeAdminNotes } from "./notes";
import { parseAdminEmail } from "./support";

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
