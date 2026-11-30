import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { DebtEntry } from "@/lib/debts/debts";
import { deferred } from "@/test-support/async";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

const mockStore = {
  status: "ready" as "idle" | "loading" | "ready",
  record: undefined as DebtEntry | undefined,
};
const mockActions = {
  saveDebt: jest.fn(async (_input: unknown, id?: string) => id ?? "debt-new"),
  deleteDebt: jest.fn(async (_id: string) => undefined),
  forgive: jest.fn(async (_id: string) => undefined),
  reopen: jest.fn(async (_id: string) => undefined),
  markSettled: jest.fn(async (_id: string) => undefined),
  addPayment: jest.fn(async (_id: string, _payment: unknown) => undefined),
  removePayment: jest.fn(async (_id: string, _paymentId: string) => undefined),
};

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/debts/debts-store", () => ({
  useDebts: () => ({ status: mockStore.status }),
  useDebt: (id: string | undefined) => (id ? mockStore.record : undefined),
  // Getter: the factory runs before `mockActions` is initialised (import hoisting).
  get debtsActions() {
    return mockActions;
  },
}));
jest.mock("@/components/debts/debt-photo-card", () => {
  const { Text } = require("react-native");
  return { DebtPhotoCard: ({ debtId }: { debtId: string }) => <Text>{`photo:${debtId}`}</Text> };
});
jest.mock("./debt-payments-card", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    DebtPaymentsCard: (props: {
      currency: string;
      onAdd: (payment: unknown) => Promise<unknown>;
      onRemove: (id: string) => void;
    }) => (
      <View>
        <Text>{`payments:${props.currency}`}</Text>
        <Pressable
          accessibilityLabel="add-payment"
          onPress={() => void props.onAdd({ id: "p2", date: "2026-11-25", amount: 10 })}
        />
        <Pressable accessibilityLabel="remove-payment" onPress={() => props.onRemove("p1")} />
      </View>
    ),
  };
});
jest.mock("./debt-form-card", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    DebtFormCard: (props: {
      form: { counterparty: string };
      error: string | null;
      saving: boolean;
      onChange: (key: string, value: string) => void;
      onSave: () => void;
      onCancel: () => void;
    }) => (
      <View>
        <Text>{`form:${props.form.counterparty}`}</Text>
        {props.error ? <Text>{props.error}</Text> : null}
        <Pressable
          accessibilityLabel="fill"
          onPress={() => {
            props.onChange("counterparty", "Bilal");
            props.onChange("amount", "250");
          }}
        />
        <Pressable accessibilityLabel="save" onPress={props.onSave} />
        <Pressable
          accessibilityLabel="save-twice"
          onPress={() => {
            props.onSave();
            props.onSave();
          }}
        />
        <Pressable accessibilityLabel="cancel" onPress={props.onCancel} />
      </View>
    ),
  };
});

import { DebtDetailBody } from "./debt-detail-body";

function debt(overrides: Partial<DebtEntry> = {}): DebtEntry {
  return {
    id: "d1",
    kind: "debt",
    direction: "i_owe",
    counterparty: "Yusuf",
    amount: 100,
    currency: "USD",
    createdOn: "2026-11-01",
    payments: [{ id: "p1", date: "2026-11-02", amount: 40 }],
    status: "open",
    updatedAt: "2026-11-02T10:00:00.000Z",
    ...overrides,
  } as DebtEntry;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  resetExpoRouterMock();
  resetToastMock();
  mockStore.status = "ready";
  mockStore.record = undefined;
  for (const fn of Object.values(mockActions)) fn.mockClear();
  mockActions.saveDebt.mockImplementation(async (_input: unknown, id?: string) => id ?? "debt-new");
  mockActions.deleteDebt.mockImplementation(async () => undefined);
});

describe("DebtDetailBody loading and missing records", () => {
  it("shows a skeleton while the vault opens an existing record", async () => {
    mockStore.status = "loading";
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(screen.queryByText("This record no longer exists.")).toBeNull();
    expect(screen.queryByText(/^form:/)).toBeNull();
  });

  it("starts a new record straight away, even while the vault opens", async () => {
    mockStore.status = "loading";
    await renderWithTheme(<DebtDetailBody id="new" />);
    expect(screen.getByText("form:")).toBeTruthy();
  });

  it("says a deleted record is gone and goes back to the list", async () => {
    await renderWithTheme(<DebtDetailBody id="gone" />);
    expect(screen.getByText("This record no longer exists.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Back to debts"));
    expect(mockRouter.replace).toHaveBeenCalledWith("/debts");
  });

  it("lets a master-detail host close a missing record", async () => {
    const onClosed = jest.fn();
    await renderWithTheme(<DebtDetailBody id="gone" onClosed={onClosed} />);
    await fireEvent.press(screen.getByText("Back to debts"));
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe("DebtDetailBody creating", () => {
  it("shows the validation error instead of saving", async () => {
    await renderWithTheme(<DebtDetailBody id="new" />);
    await fireEvent.press(screen.getByLabelText("save"));
    expect(screen.getByText("Add who this record is with.")).toBeTruthy();
    expect(mockActions.saveDebt).not.toHaveBeenCalled();
  });

  it("saves once on a double tap and swaps the route to the new record", async () => {
    await renderWithTheme(<DebtDetailBody id="new" />);
    await fireEvent.press(screen.getByLabelText("fill"));
    await fireEvent.press(screen.getByLabelText("save-twice"));
    await settle();
    expect(mockActions.saveDebt).toHaveBeenCalledTimes(1);
    expect(mockActions.saveDebt).toHaveBeenCalledWith(
      expect.objectContaining({ counterparty: "Bilal", amount: 250 }),
      undefined,
    );
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/debts/[id]",
      params: { id: "debt-new" },
    });
  });

  it("hands a new record to the host, then updates that record on the next save", async () => {
    const onCreated = jest.fn();
    await renderWithTheme(<DebtDetailBody id="new" onCreated={onCreated} />);
    await fireEvent.press(screen.getByLabelText("fill"));
    await fireEvent.press(screen.getByLabelText("save"));
    await settle();
    expect(onCreated).toHaveBeenCalledWith("debt-new");
    expect(mockRouter.replace).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByLabelText("save"));
    await settle();
    expect(mockActions.saveDebt).toHaveBeenLastCalledWith(expect.anything(), "debt-new");
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("toasts a failed save and lets the user try again", async () => {
    mockActions.saveDebt.mockRejectedValueOnce(new Error("vault locked"));
    await renderWithTheme(<DebtDetailBody id="new" />);
    await fireEvent.press(screen.getByLabelText("fill"));
    await fireEvent.press(screen.getByLabelText("save"));
    await settle();
    expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again.");
    await fireEvent.press(screen.getByLabelText("save"));
    await settle();
    expect(mockActions.saveDebt).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the debts list", undefined],
    ["the host", jest.fn()],
  ])("cancelling a new record closes to %s", async (_label, onClosed) => {
    await renderWithTheme(<DebtDetailBody id="new" onClosed={onClosed} />);
    await fireEvent.press(screen.getByLabelText("cancel"));
    if (onClosed) expect(onClosed).toHaveBeenCalledTimes(1);
    else expect(mockRouter.replace).toHaveBeenCalledWith("/debts");
  });
});

describe("DebtDetailBody viewing", () => {
  const onPlatform = usePlatformSwitch();

  it("shows a loan with amounts, due date, witnesses and notes", async () => {
    mockStore.record = debt({
      dueOn: "2026-12-01",
      witnesses: ["Omar", "Zaid"],
      notes: "Repay after harvest",
    });
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(screen.getByText("I owe · Open")).toBeTruthy();
    expect(screen.getByText("Yusuf")).toBeTruthy();
    expect(screen.getByText(/Amount .*100.* · paid .*40.* · left .*60/)).toBeTruthy();
    expect(screen.getByText(/ · Due /)).toBeTruthy();
    expect(screen.getByText("Witnesses: Omar, Zaid")).toBeTruthy();
    expect(screen.getByText("Repay after harvest")).toBeTruthy();
    expect(screen.getByText("payments:USD")).toBeTruthy();
    expect(screen.getByText("photo:d1")).toBeTruthy();
    // A loan with a principal is settled through repayments, not "Mark as returned".
    expect(screen.queryByText("Mark as returned")).toBeNull();
    expect(screen.queryByText("I forgive this debt")).toBeNull();
    expect(screen.queryByText("Reopen")).toBeNull();
  });

  it("shows a trust item without amounts or a due date and marks it returned", async () => {
    mockStore.record = debt({
      direction: "trust_held",
      amount: undefined,
      currency: undefined,
      item: "Watch",
      payments: [],
    });
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(screen.getByText("Watch")).toBeTruthy();
    expect(screen.queryByText(/^Amount /)).toBeNull();
    expect(screen.queryByText(/ · Due /)).toBeNull();
    expect(screen.queryByText(/^payments:/)).toBeNull();
    await fireEvent.press(screen.getByText("Mark as returned"));
    expect(mockActions.markSettled).toHaveBeenCalledWith("d1");
  });

  it("shows zero left for a principal that can't be read", async () => {
    mockStore.record = debt({ amount: Number.POSITIVE_INFINITY, payments: [] });
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(screen.getByText(/ · left .*0/)).toBeTruthy();
  });

  it("edits, then cancels back to the record view", async () => {
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByText("Edit"));
    expect(screen.getByText("form:Yusuf")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("cancel"));
    expect(screen.getByText("Yusuf")).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("saves an edited record in place", async () => {
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByText("Edit"));
    await fireEvent.press(screen.getByLabelText("save"));
    await settle();
    expect(mockActions.saveDebt).toHaveBeenCalledWith(
      expect.objectContaining({ counterparty: "Yusuf" }),
      "d1",
    );
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(screen.getByText("Edit")).toBeTruthy();
  });

  it("forgives money owed to me after confirming", async () => {
    mockStore.record = debt({ direction: "owed_to_me" });
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByText("I forgive this debt"));
    expect(screen.getByText("Forgive this debt?")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText("Forgive this debt?")).toBeNull();
    expect(mockActions.forgive).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("I forgive this debt"));
    const buttons = screen.getAllByText("I forgive this debt");
    await fireEvent.press(buttons[buttons.length - 1]);
    expect(mockActions.forgive).toHaveBeenCalledWith("d1");
  });

  it("shows the forgiven note and reopens a closed record", async () => {
    mockStore.record = debt({ direction: "owed_to_me", status: "forgiven" });
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(
      screen.getByText("You forgave this debt as sadaqah. May Allah accept it from you."),
    ).toBeTruthy();
    expect(screen.queryByText("I forgive this debt")).toBeNull();
    await fireEvent.press(screen.getByText("Reopen"));
    expect(mockActions.reopen).toHaveBeenCalledWith("d1");
  });

  it("adds a repayment and removes one after confirming", async () => {
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByLabelText("add-payment"));
    expect(mockActions.addPayment).toHaveBeenCalledWith("d1", {
      id: "p2",
      date: "2026-11-25",
      amount: 10,
    });

    await fireEvent.press(screen.getByLabelText("remove-payment"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByText("Remove this repayment?")).toBeNull();
    expect(mockActions.removePayment).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByLabelText("remove-payment"));
    expect(screen.getByText("Remove this repayment?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Remove"));
    expect(mockActions.removePayment).toHaveBeenCalledWith("d1", "p1");
  });

  it("deletes after confirming and closes", async () => {
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByText("Delete this record"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(mockActions.deleteDebt).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("Delete this record"));
    expect(screen.getByText("Delete this record?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Delete"));
    await settle();
    expect(mockActions.deleteDebt).toHaveBeenCalledWith("d1");
    expect(mockRouter.replace).toHaveBeenCalledWith("/debts");
  });

  it("stays on the record when deleting fails", async () => {
    const work = deferred<undefined>();
    mockActions.deleteDebt.mockReturnValueOnce(work.promise);
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    await fireEvent.press(screen.getByText("Delete this record"));
    await fireEvent.press(screen.getByText("Delete"));
    await act(async () => {
      work.reject(new Error("vault locked"));
      await work.promise.catch(() => undefined);
    });
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("Couldn't save. Please try again."),
    );
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("hides the document photo on TV", async () => {
    onPlatform({ isTV: true });
    mockStore.record = debt();
    await renderWithTheme(<DebtDetailBody id="d1" />);
    expect(screen.getByText("Yusuf")).toBeTruthy();
    expect(screen.queryByText("photo:d1")).toBeNull();
  });
});
