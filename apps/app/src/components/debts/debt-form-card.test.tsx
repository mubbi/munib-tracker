import { fireEvent, screen } from "@testing-library/react-native";

import type { DebtFormState } from "@/lib/debts/debt-form";
import { renderWithTheme } from "@/test-support/render";

import { DebtFormCard } from "./debt-form-card";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
// The currency picker sheet is its own component; a stub picks a code directly.
jest.mock("@/components/money/currency-field", () => {
  const { Pressable, Text } = require("react-native");
  return {
    CurrencyField: ({
      label,
      value,
      onChange,
    }: {
      label: string;
      value: string;
      onChange: (code: string) => void;
    }) => (
      <Pressable accessibilityLabel={`${label}, ${value}`} onPress={() => onChange("EUR")}>
        <Text>{value}</Text>
      </Pressable>
    ),
  };
});

const BLANK: DebtFormState = {
  direction: "i_owe",
  counterparty: "",
  amount: "",
  currency: "USD",
  item: "",
  createdOn: "2026-11-01",
  dueOn: "",
  witnesses: "",
  notes: "",
};

async function renderForm(
  form: Partial<DebtFormState> = {},
  props: { error?: string | null; saving?: boolean } = {},
) {
  const onChange = jest.fn();
  const onSave = jest.fn();
  const onCancel = jest.fn();
  await renderWithTheme(
    <DebtFormCard
      form={{ ...BLANK, ...form }}
      onChange={onChange}
      error={props.error ?? null}
      saving={props.saving ?? false}
      onSave={onSave}
      onCancel={onCancel}
    />,
  );
  return { onChange, onSave, onCancel };
}

describe("DebtFormCard", () => {
  it("shows a required amount (and no item) for a loan", async () => {
    await renderForm();
    expect(screen.getByLabelText("Amount")).toBeTruthy();
    expect(screen.queryByLabelText("Value (optional)")).toBeNull();
    expect(screen.queryByLabelText("Item")).toBeNull();
  });

  it("shows an optional value and the item field for a trust", async () => {
    const { onChange } = await renderForm({ direction: "trust_held", item: "Ring" });
    expect(screen.getByLabelText("Value (optional)")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Item"), "Gold ring");
    expect(onChange).toHaveBeenCalledWith("item", "Gold ring");
  });

  it("reports every edited field by key", async () => {
    const { onChange } = await renderForm({ amount: "50" });
    await fireEvent.press(screen.getByText("Owed to me"));
    expect(onChange).toHaveBeenCalledWith("direction", "owed_to_me");
    await fireEvent.changeText(screen.getByLabelText("Person or organization"), "Bilal");
    expect(onChange).toHaveBeenCalledWith("counterparty", "Bilal");
    await fireEvent.changeText(screen.getByLabelText("Amount"), "75");
    expect(onChange).toHaveBeenCalledWith("amount", "75");
    await fireEvent.changeText(screen.getByLabelText("Amount"), "");
    expect(onChange).toHaveBeenCalledWith("amount", "");
    await fireEvent.press(screen.getByLabelText("Currency, USD"));
    expect(onChange).toHaveBeenCalledWith("currency", "EUR");
    await fireEvent.changeText(screen.getByLabelText("Witnesses (optional)"), "Ali, Umar");
    expect(onChange).toHaveBeenCalledWith("witnesses", "Ali, Umar");
    await fireEvent.changeText(screen.getByLabelText("Notes (optional)"), "Interest-free");
    expect(onChange).toHaveBeenCalledWith("notes", "Interest-free");
  });

  it("reports the record and due days picked from the calendar", async () => {
    const { onChange } = await renderForm();
    await fireEvent.press(screen.getByLabelText(/^Date,/));
    await fireEvent.press(screen.getByLabelText(/ 15, \d{4}/));
    expect(onChange).toHaveBeenCalledWith("createdOn", expect.stringMatching(/-15$/));

    await fireEvent.press(screen.getByLabelText(/^Due date \(optional\),/));
    await fireEvent.press(screen.getByText("In 1 week"));
    expect(onChange).toHaveBeenCalledWith("dueOn", "2026-11-08");
  });

  it("bases the due presets on today when the record day is not valid", async () => {
    jest.useFakeTimers({
      now: new Date(2026, 10, 20, 12),
      doNotFake: ["nextTick", "setImmediate"],
    });
    try {
      const { onChange } = await renderForm({ createdOn: "not a day" });
      await fireEvent.press(screen.getByLabelText(/^Due date \(optional\),/));
      await fireEvent.press(screen.getByText("In 1 week"));
      expect(onChange).toHaveBeenCalledWith("dueOn", "2026-11-27");
    } finally {
      jest.useRealTimers();
    }
  });

  it("shows the validation error and saves or cancels", async () => {
    const { onSave, onCancel } = await renderForm({}, { error: "Add who this record is with." });
    expect(screen.getByText("Add who this record is with.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("labels the save button while saving", async () => {
    await renderForm({}, { saving: true });
    expect(screen.queryByText("Save")).toBeNull();
    expect(screen.getByText("Saving…")).toBeTruthy();
    expect(screen.getByTestId("button-spinner")).toBeTruthy();
  });
});
