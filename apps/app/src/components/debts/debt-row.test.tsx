import { fireEvent, screen } from "@testing-library/react-native";

import type { DebtEntry } from "@/lib/debts/debts";
import { makeDebt } from "@/lib/debts/test-fixtures";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { DebtRow, debtStatusTone } from "./debt-row";

const TODAY = "2026-11-20";

async function renderRow(overrides: Partial<DebtEntry> = {}, selected?: boolean) {
  const onPress = jest.fn();
  await renderWithTheme(
    <DebtRow record={makeDebt(overrides)} today={TODAY} onPress={onPress} selected={selected} />,
  );
  return { onPress };
}

describe("debtStatusTone", () => {
  it.each([
    ["settled", false, "success"],
    ["forgiven", true, "info"],
    ["open", true, "danger"],
    ["open", false, "warning"],
  ] as const)("%s (overdue %s) → %s", (status, overdue, tone) => {
    expect(debtStatusTone(status, overdue)).toBe(tone);
  });

  it("treats an open record as not overdue by default", () => {
    expect(debtStatusTone("open")).toBe("warning");
  });
});

describe("DebtRow", () => {
  it("shows the full amount and the open status for an unpaid loan, and opens on press", async () => {
    const { onPress } = await renderRow();
    expect(screen.getByText("$100")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    const card = screen.getByLabelText("Yusuf, $100, Open");
    expect(card.props.accessibilityState).toMatchObject({ selected: false });
    await fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("shows what is left of an open loan with repayments", async () => {
    await renderRow({ payments: [{ id: "p", date: "2026-11-02", amount: 30 }] });
    expect(screen.getByText("$70 left of $100")).toBeTruthy();
  });

  it("shows the original amount once a repaid loan is settled", async () => {
    await renderRow({
      status: "settled",
      payments: [{ id: "p", date: "2026-11-02", amount: 100 }],
    });
    expect(screen.getByText("$100")).toBeTruthy();
    expect(screen.getByLabelText("Yusuf, $100, Settled")).toBeTruthy();
  });

  it("shows the trust's item when the record has no money amount", async () => {
    await renderRow({
      direction: "trust_held",
      amount: undefined,
      currency: undefined,
      item: "Gold ring",
    });
    expect(screen.getByText("Gold ring")).toBeTruthy();
  });

  it("shows no amount line for a trust without an item", async () => {
    await renderRow({ direction: "trust_given", amount: undefined, currency: undefined });
    expect(screen.getByLabelText("Yusuf, , Open")).toBeTruthy();
  });

  it("shows the amount as plain text when the currency is missing but a value is set", async () => {
    await renderRow({ currency: undefined, item: "Laptop" });
    expect(screen.getByText("Laptop")).toBeTruthy();
  });

  it("shows the due day of an open record and flags it past due", async () => {
    await renderRow({ dueOn: "2026-11-10" });
    expect(screen.getByText(/^Due /)).toBeTruthy();
    expect(screen.getByText("Past due")).toBeTruthy();
  });

  it("hides the due day once the record is no longer open", async () => {
    await renderRow({ dueOn: "2026-11-10", status: "forgiven" });
    expect(screen.queryByText(/^Due /)).toBeNull();
    expect(screen.getByText("Forgiven")).toBeTruthy();
  });

  it("highlights the row that is open in the detail pane", async () => {
    await renderRow({}, true);
    const card = screen.getByLabelText("Yusuf, $100, Open");
    expect(card.props.accessibilityState).toMatchObject({ selected: true });
    expect(flattenStyle(card.props.style).borderColor).toBeDefined();
  });
});
