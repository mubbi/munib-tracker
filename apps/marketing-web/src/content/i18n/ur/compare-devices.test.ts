import { afterEach, describe, expect, it, vi } from "vitest";
import { DEVICE_ROWS, MUNIB_DEVICES } from "@/content/compare/devices";
import { cell } from "@/content/compare/shared";
import { devicesGroupUr, NOT_ON_APP_STORE_UR } from "./compare-devices";

/** Re-imports the module with `MUNIB_DEVICES` overridden, so the module-level mapping re-runs. */
async function loadWithMunibDevices(overrides: Partial<typeof MUNIB_DEVICES>) {
  vi.resetModules();
  vi.doMock("@/content/compare/devices", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/content/compare/devices")>();
    return { ...actual, MUNIB_DEVICES: { ...actual.MUNIB_DEVICES, ...overrides } };
  });
  return import("./compare-devices");
}

afterEach(() => {
  vi.doUnmock("@/content/compare/devices");
  vi.resetModules();
});

describe("devicesGroupUr", () => {
  it("translates every row and Munib note while keeping the English statuses", () => {
    const group = devicesGroupUr({});
    expect(group.group).toBe("ڈیوائسز اور پلیٹ فارمز");
    expect(group.rows).toHaveLength(DEVICE_ROWS.length);
    expect(group.rows[0]?.feature).not.toBe(DEVICE_ROWS[0].feature);
    const web = group.rows[0]?.cells.munib;
    expect(web).toEqual({ status: "yes", note: "کسی بھی جدید براؤزر میں مکمل ایپ" });
    DEVICE_ROWS.forEach(({ key }, i) => {
      const row = group.rows[i];
      expect(row?.feature).toBeTruthy();
      const munib = row?.cells.munib;
      const english = MUNIB_DEVICES[key];
      expect(munib && "status" in munib && munib.status).toBe(
        "status" in english && english.status,
      );
    });
  });

  it("fills unlisted competitor devices with Not verified and appends extra rows", () => {
    const extra = { feature: "Siri", cells: { munib: cell.yes() } };
    const group = devicesGroupUr({ other: { web: cell.no() } }, [extra]);
    expect(group.rows[0]?.cells.other).toEqual(cell.no());
    expect(group.rows[1]?.cells.other).toEqual(cell.unverified());
    expect(group.rows.at(-1)).toBe(extra);
  });

  it("keeps the 'not on the App Store' cell's status with a translated note", () => {
    expect(NOT_ON_APP_STORE_UR).toEqual({
      status: "no",
      note: "اس کی App Store لسٹنگ میں درج نہیں",
    });
  });
});

describe("Munib device cells (Urdu mapping)", () => {
  it("passes text cells and cells without a note through unchanged", async () => {
    const text = cell.text("Free");
    const bare = cell.partial();
    const { devicesGroupUr: group } = await loadWithMunibDevices({ web: text, pwa: bare });
    const rows = group({}).rows;
    expect(rows[0]?.cells.munib).toBe(text);
    expect(rows[1]?.cells.munib).toBe(bare);
  });

  it("refuses to load when an English device note has no Urdu copy", async () => {
    await expect(loadWithMunibDevices({ web: cell.yes("Brand-new note") })).rejects.toThrow(
      'Missing Urdu for device cell "Brand-new note"',
    );
  });
});
