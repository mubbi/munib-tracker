import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { readJSON } from "@/db/store";
import { vaultDocMerge } from "@/lib/vault/vault-docs";
import { emptyWasiyyahData } from "@/lib/wasiyyah/wasiyyah";
import { wasiyyahActions, wasiyyahVault } from "@/lib/wasiyyah/wasiyyah-store";
import { resetVaultTestState } from "@/test-support/mocks/vault";

import { debtEntries } from "./debts";
import { type DebtInput, debtsActions, debtsVault, useDebt, useDebts } from "./debts-store";
import { mergeDebtsDocs } from "./merge";

jest.mock("react-native-quick-crypto", () => require("react-native-quick-crypto/jest"));
jest.mock(
  "@/lib/storage/safe-secure-store",
  () => require("@/test-support/mocks/safe-secure-store").safeSecureStoreMock,
);
const mockReschedule = jest.fn();
jest.mock("@/lib/notifications/reschedule", () => ({
  requestReminderReschedule: () => mockReschedule(),
}));

const idle = {
  isReady: false,
  items: [],
  doc: { v: 1 as const, items: {} },
  status: "idle" as const,
};

beforeEach(async () => {
  await resetVaultTestState();
  debtsVault.store.setState(idle);
  wasiyyahVault.store.setState(idle);
  mockReschedule.mockClear();
});

describe("debts vault store", () => {
  it("registers the repayment-summing merge", () => {
    expect(vaultDocMerge("debts")).toBe(mergeDebtsDocs);
  });

  it("saves encrypted, settles on full repayment and reschedules reminders", async () => {
    await debtsVault.actions.load();
    const id = await debtsActions.saveDebt({
      direction: "i_owe",
      counterparty: "Bilal Secret",
      amount: 200,
      currency: "USD",
      createdOn: "2026-11-01",
      dueOn: "2026-12-01",
      payments: [],
      status: "open",
    });
    await debtsActions.addPayment(id, { amount: 200, date: "2026-11-20" });
    const [debt] = debtEntries(debtsVault.store.getState().items);
    expect(debt).toMatchObject({ counterparty: "Bilal Secret", status: "settled" });
    expect(JSON.stringify(await readJSON(DB_KEYS.vaultDebts, null))).not.toContain("Bilal");
    expect(mockReschedule).toHaveBeenCalled();
  });

  it("keeps vows in the same document", async () => {
    await debtsVault.actions.load();
    await debtsActions.addVow("  Feed ten people ");
    const vow = debtsVault.store.getState().items.find((i) => i.kind === "vow");
    expect(vow).toMatchObject({ text: "Feed ten people", fulfilled: false });
    await debtsActions.setVowFulfilled(vow?.id ?? "", true);
    expect(debtsVault.store.getState().items.find((i) => i.kind === "vow")).toMatchObject({
      fulfilled: true,
    });
  });

  it("flags the wasiyyah for review when open debts move by more than 20%", async () => {
    await debtsVault.actions.load();
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(
      { ...emptyWasiyyahData("2026-11-01", "USD"), testator: { name: "A", date: "2026-11-01" } },
      [],
    );
    await debtsActions.saveDebt({
      direction: "i_owe",
      counterparty: "Yusuf",
      amount: 50,
      currency: "USD",
      createdOn: "2026-11-02",
      payments: [],
      status: "open",
    });
    const settings = wasiyyahVault.store.getState().items.find((i) => i.kind === "settings");
    expect(settings?.kind === "settings" && settings.debtsChangeNoticedOn).toBeTruthy();
  });

  it("reschedules the wasiyyah review reminder after a save and an interval change (NF-3.9)", async () => {
    await wasiyyahVault.actions.load();
    await wasiyyahActions.saveVersion(
      { ...emptyWasiyyahData("2026-11-01", "USD"), testator: { name: "A", date: "2026-11-01" } },
      [],
    );
    expect(mockReschedule).toHaveBeenCalledTimes(1);
    mockReschedule.mockClear();
    await wasiyyahActions.setReviewInterval(6);
    expect(mockReschedule).toHaveBeenCalledTimes(1);
    mockReschedule.mockClear();
    await wasiyyahActions.markReviewed([]);
    expect(mockReschedule).toHaveBeenCalledTimes(1);
  });
});

const LOAN: DebtInput = {
  direction: "owed_to_me",
  counterparty: "Hamza",
  amount: 100,
  currency: "USD",
  createdOn: "2026-11-01",
  payments: [],
  status: "open",
};

function debtById(id: string) {
  return debtEntries(debtsVault.store.getState().items).find((d) => d.id === id);
}

describe("debts actions", () => {
  beforeEach(async () => {
    await debtsVault.actions.load();
  });

  it("removes a payment, forgives and reopens", async () => {
    const id = await debtsActions.saveDebt(LOAN);
    await debtsActions.addPayment(id, { amount: 30, date: "2026-11-05" });
    const paymentId = debtById(id)?.payments[0]?.id ?? "";
    await debtsActions.removePayment(id, paymentId);
    expect(debtById(id)?.payments).toEqual([]);

    await debtsActions.forgive(id, "2026-11-10");
    expect(debtById(id)).toMatchObject({ status: "forgiven", forgivenOn: "2026-11-10" });
    await debtsActions.reopen(id);
    expect(debtById(id)?.status).toBe("open");
  });

  it("marks a principal-less trust settled by hand", async () => {
    const id = await debtsActions.saveDebt({
      ...LOAN,
      direction: "trust_held",
      amount: undefined,
      item: "Gold ring",
    });
    await debtsActions.markSettled(id);
    expect(debtById(id)?.status).toBe("settled");
  });

  it("forgives as of today by default", async () => {
    jest.useFakeTimers({
      now: new Date(2026, 10, 12, 12),
      doNotFake: ["setImmediate", "nextTick"],
    });
    try {
      const id = await debtsActions.saveDebt(LOAN);
      await debtsActions.forgive(id);
      expect(debtById(id)?.forgivenOn).toBe("2026-11-12");
    } finally {
      jest.useRealTimers();
    }
  });

  it("saves under a given id and ignores changes to unknown, deleted or non-debt ids", async () => {
    await debtsActions.saveDebt(LOAN, "fixed-id");
    expect(debtById("fixed-id")?.counterparty).toBe("Hamza");

    await debtsActions.addVow("Pray two rakahs");
    const vowId = debtsVault.store.getState().items.find((i) => i.kind === "vow")?.id ?? "";
    const before = debtsVault.store.getState().doc;
    await debtsActions.markSettled("missing");
    await debtsActions.markSettled(vowId);
    await debtsActions.setDocumentPhoto(
      "missing",
      new Uint8Array([0xff, 0xd8, 0xff]),
      "image/jpeg",
    );
    await debtsActions.removeDocumentPhoto("missing");
    await debtsActions.removeDocumentPhoto("fixed-id"); // no photo attached
    expect(debtsVault.store.getState().doc).toBe(before);

    await debtsActions.deleteDebt("fixed-id");
    await debtsActions.markSettled("fixed-id");
    expect(debtById("fixed-id")).toBeUndefined();
  });

  it("ignores blank vows, and fulfilment of unknown, deleted or non-vow ids", async () => {
    await debtsActions.addVow("   ");
    expect(debtsVault.store.getState().items).toEqual([]);

    const debtId = await debtsActions.saveDebt(LOAN);
    await debtsActions.addVow("Fast a day");
    const vowId = debtsVault.store.getState().items.find((i) => i.kind === "vow")?.id ?? "";
    await debtsActions.deleteVow(vowId);
    expect(debtsVault.store.getState().items.some((i) => i.kind === "vow")).toBe(false);

    const before = debtsVault.store.getState().doc;
    await debtsActions.setVowFulfilled("missing", true);
    await debtsActions.setVowFulfilled(vowId, true);
    await debtsActions.setVowFulfilled(debtId, true);
    expect(debtsVault.store.getState().doc).toBe(before);
  });
});

describe("debts hooks", () => {
  it("useDebts loads the vault and splits debts from vows", async () => {
    await debtsVault.actions.load();
    const id = await debtsActions.saveDebt(LOAN);
    await debtsActions.addVow("Give sadaqah");
    debtsVault.store.setState({ isReady: false, status: "idle" } as never);

    const { result } = await renderHook(() => useDebts());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.debts.map((d) => d.id)).toEqual([id]);
    expect(result.current.vows.map((v) => v.text)).toEqual(["Give sadaqah"]);
    expect(result.current.error).toBeNull();
  });

  it("useDebt returns a debt by id, and nothing for vows or a missing id", async () => {
    await debtsVault.actions.load();
    const id = await debtsActions.saveDebt(LOAN);
    await debtsActions.addVow("Read Surah Kahf");
    const vowId = debtsVault.store.getState().items.find((i) => i.kind === "vow")?.id ?? "";

    const { result, rerender } = await renderHook(({ debtId }) => useDebt(debtId), {
      initialProps: { debtId: id as string | undefined },
    });
    expect(result.current?.counterparty).toBe("Hamza");
    await act(async () => rerender({ debtId: vowId }));
    expect(result.current).toBeUndefined();
    await act(async () => rerender({ debtId: undefined }));
    expect(result.current).toBeUndefined();
  });
});
