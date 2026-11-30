import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { DebtEntry } from "@/lib/debts/debts";
import { useDebts } from "@/lib/debts/debts-store";
import { makeDebt } from "@/lib/debts/test-fixtures";
import { useDebtsStatementExport } from "@/lib/debts/use-debts-export";
import { deferred } from "@/test-support/async";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import { DebtsScreenBody } from "./debts-screen-body";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/debts/debts-store", () => ({
  useDebts: jest.fn(),
  debtsActions: { addVow: jest.fn(), setVowFulfilled: jest.fn(), deleteVow: jest.fn() },
}));
jest.mock("@/lib/debts/use-obligations", () => ({ useObligationsSummary: () => [] }));
const mockExport = jest.fn();
jest.mock("@/lib/debts/use-debts-export", () => ({ useDebtsStatementExport: jest.fn() }));
// The vault unlock notice pulls in the vault key UI; its own suite covers it.
jest.mock("@/components/self-review/vault-state-notice", () => {
  const { Text } = require("react-native");
  return {
    VaultStateNotice: ({ status, error }: { status: string; error: string | null }) => (
      <Text>{`vault-notice:${status}:${error ?? "none"}`}</Text>
    ),
  };
});

const mockedUseDebts = useDebts as jest.Mock;

/** Calls the body with no props object at all — its props are optional (`= {}`). */
function Direct() {
  return DebtsScreenBody();
}

function setDebts(
  debts: DebtEntry[],
  status: "idle" | "loading" | "ready" | "locked" | "error" = "ready",
  error: string | null = null,
) {
  mockedUseDebts.mockReturnValue({ debts, vows: [], status, error });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetToastMock();
  (useDebtsStatementExport as jest.Mock).mockReturnValue(mockExport);
  mockExport.mockResolvedValue("shared");
});

describe("DebtsScreenBody — vault states", () => {
  it.each([
    ["locked", null, "vault-notice:locked:none"],
    ["error", "vault-unavailable", "vault-notice:error:vault-unavailable"],
  ] as const)("shows the vault notice when %s", async (status, error, text) => {
    setDebts([], status, error);
    await renderWithTheme(<DebtsScreenBody />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText("I still owe")).toBeNull();
  });

  it("shows no totals while the record is still opening", async () => {
    setDebts([], "loading");
    await renderWithTheme(<DebtsScreenBody />);
    expect(screen.queryByText("I still owe")).toBeNull();
    expect(screen.queryByText(/vault-notice/)).toBeNull();
  });
});

describe("DebtsScreenBody — list", () => {
  it("shows a dash when nothing is outstanding and adds a record from the empty state", async () => {
    setDebts([]);
    await renderWithTheme(<DebtsScreenBody />);
    expect(screen.getAllByText("—")).toHaveLength(2);
    await fireEvent.press(screen.getByText("Add a record"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/debts/[id]",
      params: { id: "new", direction: "i_owe" },
    });
  });

  it("adds a trust held from the trusts tab through the master–detail callback", async () => {
    setDebts([]);
    const onAddRecord = jest.fn();
    await renderWithTheme(<DebtsScreenBody onAddRecord={onAddRecord} />);
    await fireEvent.press(screen.getByText("Trusts"));
    await fireEvent.press(screen.getByText("Add a record"));
    expect(onAddRecord).toHaveBeenCalledWith("trust_held");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("totals open records per currency, including ones without a currency", async () => {
    setDebts([
      makeDebt({ id: "a", amount: 100 }),
      makeDebt({ id: "b", amount: 40, currency: undefined }),
      makeDebt({ id: "c", direction: "owed_to_me", amount: 25, currency: "EUR" }),
    ]);
    await renderWithTheme(<DebtsScreenBody />);
    expect(screen.getByText("$100 · 40")).toBeTruthy();
    expect(screen.getByText("€25")).toBeTruthy();
  });

  it("pushes the record on a phone and marks the selected row", async () => {
    setDebts([makeDebt({ id: "a", counterparty: "Yusuf" })]);
    await renderWithTheme(<DebtsScreenBody selectedId="a" />);
    const row = screen.getByLabelText("Yusuf, $100, Open");
    expect(row.props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(row);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/debts/[id]",
      params: { id: "a" },
    });
  });

  it("opens the record beside the list and adds from the button under it", async () => {
    setDebts([makeDebt({ id: "a", counterparty: "Yusuf" })]);
    const onOpenRecord = jest.fn();
    const onAddRecord = jest.fn();
    await renderWithTheme(
      <DebtsScreenBody onOpenRecord={onOpenRecord} onAddRecord={onAddRecord} />,
    );
    await fireEvent.press(screen.getByLabelText("Yusuf, $100, Open"));
    expect(onOpenRecord).toHaveBeenCalledWith("a");
    await fireEvent.press(screen.getByText("Add a record"));
    expect(onAddRecord).toHaveBeenCalledWith("i_owe");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe("DebtsScreenBody — more", () => {
  it("renders the phone layout when called with no props at all", async () => {
    setDebts([]);
    await renderWithTheme(<Direct />);
    await fireEvent.press(screen.getByText("Add a record"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/debts/[id]",
      params: { id: "new", direction: "i_owe" },
    });
  });

  it("links to the wasiyyah", async () => {
    setDebts([]);
    await renderWithTheme(<DebtsScreenBody />);
    await fireEvent.press(
      screen.getByLabelText("Your wasiyyah. Make sure these are paid before any bequest"),
    );
    expect(mockRouter.push).toHaveBeenCalledWith("/wasiyyah");
  });

  it("exports the statement and says it is preparing meanwhile", async () => {
    const debts = [makeDebt()];
    setDebts(debts);
    const pending = deferred<"shared">();
    mockExport.mockReturnValueOnce(pending.promise);
    await renderWithTheme(<DebtsScreenBody />);
    await fireEvent.press(screen.getByText("Export a statement"));
    expect(mockExport).toHaveBeenCalledWith(
      expect.objectContaining({ debts, obligations: [], today: expect.any(String) }),
    );
    expect(screen.getByText("Preparing the document…")).toBeTruthy();
    pending.resolve("shared");
    await waitFor(() =>
      expect(screen.getByText("Print or save a copy of this record")).toBeTruthy(),
    );
  });
});
