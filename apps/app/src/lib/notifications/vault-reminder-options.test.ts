import { type VaultDoc, vault } from "@/lib/vault";

import { vaultReminderOptions } from "./vault-reminder-options";

const UPDATED = "2026-11-20T10:00:00.000Z";

function docOf(items: Record<string, unknown>[]): VaultDoc<unknown> {
  return {
    v: 1,
    items: Object.fromEntries(
      items.map((item, i) => [`item-${i}`, { id: `item-${i}`, updatedAt: UPDATED, ...item }]),
    ),
  } as VaultDoc<unknown>;
}

function mockVaultDocs(docs: {
  debts?: VaultDoc<unknown> | Error;
  wasiyyah?: VaultDoc<unknown> | Error;
}) {
  jest.spyOn(vault, "read").mockImplementation((async (id: string) => {
    const value = docs[id as "debts" | "wasiyyah"];
    if (!value || value instanceof Error) throw value ?? new Error("missing");
    return value;
  }) as never);
}

afterEach(() => jest.restoreAllMocks());

describe("vaultReminderOptions", () => {
  it("yields nothing when both vault documents are locked", async () => {
    mockVaultDocs({ debts: new Error("locked"), wasiyyah: new Error("locked") });
    await expect(vaultReminderOptions()).resolves.toEqual({});
  });

  it("lists due dates of open debts only", async () => {
    mockVaultDocs({
      debts: docOf([
        { kind: "debt", status: "open", dueOn: "2026-12-05" },
        { kind: "debt", status: "open" },
        { kind: "debt", status: "settled", dueOn: "2026-12-06" },
        { kind: "debt", status: "open", dueOn: "2026-12-07", deletedAt: UPDATED },
        { kind: "vow", status: "open", dueOn: "2026-12-08" },
      ]),
      wasiyyah: new Error("locked"),
    });
    await expect(vaultReminderOptions()).resolves.toEqual({ debtDueDates: ["2026-12-05"] });
  });

  it("dates the wasiyyah review from the last review", async () => {
    mockVaultDocs({
      debts: new Error("locked"),
      wasiyyah: docOf([
        { kind: "settings", reviewIntervalMonths: 12, lastReviewedAt: "2026-01-15T12:00:00.000Z" },
      ]),
    });
    await expect(vaultReminderOptions()).resolves.toEqual({ wasiyyahReviewDueOn: "2027-01-15" });
  });

  it("dates the wasiyyah review from the newest saved version", async () => {
    mockVaultDocs({
      debts: docOf([]),
      wasiyyah: docOf([
        { kind: "version", createdAt: "2026-02-10T12:00:00.000Z", data: {} },
        { kind: "version", createdAt: "2026-03-10T12:00:00.000Z", data: {} },
      ]),
    });
    await expect(vaultReminderOptions()).resolves.toEqual({
      debtDueDates: [],
      wasiyyahReviewDueOn: "2027-03-10",
    });
  });

  it("has no review date for an empty wasiyyah", async () => {
    mockVaultDocs({ debts: new Error("locked"), wasiyyah: docOf([]) });
    await expect(vaultReminderOptions()).resolves.toEqual({ wasiyyahReviewDueOn: null });
  });
});
