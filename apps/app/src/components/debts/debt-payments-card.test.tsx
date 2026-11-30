import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import type { DebtEntry } from "@/lib/debts/debts";
import { makeDebt } from "@/lib/debts/test-fixtures";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

import { DebtPaymentsCard } from "./debt-payments-card";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
// A plain text field instead of the calendar picker, so a malformed day can be entered.
jest.mock("@/components/records/day-input", () => {
  const { TextInput } = require("react-native");
  return {
    DayInput: ({
      label,
      value,
      onChangeText,
    }: {
      label: string;
      value: string;
      onChangeText: (text: string) => void;
    }) => <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} />,
  };
});

async function renderCard(
  overrides: Partial<DebtEntry> = {},
  onAdd: jest.Mock = jest.fn(async () => true),
) {
  const onRemove = jest.fn();
  await renderWithTheme(
    <DebtPaymentsCard
      record={makeDebt(overrides)}
      currency="USD"
      onAdd={onAdd}
      onRemove={onRemove}
    />,
  );
  return { onAdd, onRemove };
}

const amountField = () => screen.getByLabelText("Repayment amount");

beforeEach(() => {
  resetExpoRouterMock();
});

describe("DebtPaymentsCard", () => {
  it("says there are no repayments yet", async () => {
    await renderCard();
    expect(screen.getByText("No repayments yet.")).toBeTruthy();
  });

  it("lists repayments with their note and removes one on request", async () => {
    const { onRemove } = await renderCard({
      payments: [
        { id: "p1", date: "2026-11-02", amount: 30, note: "cash" },
        { id: "p2", date: "2026-11-05", amount: 20 },
      ],
    });
    expect(screen.getByText("$30")).toBeTruthy();
    expect(screen.getByText("$20")).toBeTruthy();
    expect(screen.getByText(/ · cash$/)).toBeTruthy();
    await fireEvent.press(screen.getAllByLabelText("Remove repayment")[1]);
    expect(onRemove).toHaveBeenCalledWith("p2");
  });

  it("hides the add form once the record is no longer open", async () => {
    await renderCard({ status: "settled" });
    expect(screen.queryByLabelText("Repayment amount")).toBeNull();
    expect(screen.queryByText("Add repayment")).toBeNull();
  });

  it("flags a missing amount on the field and clears it when an amount is typed", async () => {
    const { onAdd } = await renderCard();
    await fireEvent.press(screen.getByText("Add repayment"));
    expect(screen.getByText("Enter the amount repaid.")).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
    await fireEvent.changeText(amountField(), "10");
    expect(screen.queryByText("Enter the amount repaid.")).toBeNull();
  });

  it("shows a bad repayment date as a callout (the amount itself is fine)", async () => {
    const { onAdd } = await renderCard();
    await fireEvent.changeText(amountField(), "5");
    await fireEvent.changeText(screen.getByLabelText("Repayment date"), "31/02");
    await fireEvent.press(screen.getByText("Add repayment"));
    expect(screen.getByText("Use a valid date in the form YYYY-MM-DD.")).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("adds a repayment with its note and clears the form once stored", async () => {
    const { onAdd } = await renderCard();
    await fireEvent.changeText(amountField(), "25");
    await fireEvent.changeText(screen.getByLabelText("Note (optional)"), "bank transfer");
    await fireEvent.press(screen.getByText("Add repayment"));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 25, note: "bank transfer" }),
    );
    await waitFor(() => expect(screen.getByLabelText("Note (optional)").props.value).toBe(""));
  });

  it("keeps the typed repayment when it could not be stored", async () => {
    const { onAdd } = await renderCard(
      {},
      jest.fn(async () => false),
    );
    await fireEvent.changeText(amountField(), "25");
    await fireEvent.changeText(screen.getByLabelText("Note (optional)"), "bank transfer");
    await fireEvent.press(screen.getByText("Add repayment"));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("Note (optional)").props.value).toBe("bank transfer");
  });

  it("warns about riba when a repayment exceeds the principal and links to the guide", async () => {
    await renderCard();
    await fireEvent.changeText(amountField(), "130");
    expect(screen.getByText(/This would repay \$30 more than was lent/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Read about the prohibition of riba"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/finance/[topic]",
      params: { topic: "riba-prohibition" },
    });
  });
});
