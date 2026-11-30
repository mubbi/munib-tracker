import type { WasiyyahBequest } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";

import { renderWithTheme } from "@/test-support/render";

import { WasiyyahBequestCard } from "./wasiyyah-bequest-card";

function bequest(overrides: Partial<WasiyyahBequest> = {}): WasiyyahBequest {
  return {
    id: "b1",
    beneficiary: "Zayd",
    kind: "person",
    isHeir: false,
    amount: 100,
    ...overrides,
  };
}

async function renderCard(overrides: Partial<WasiyyahBequest> = {}, currency?: string) {
  const handlers = { onChange: jest.fn(), onRemove: jest.fn(), onPickHeir: jest.fn() };
  await renderWithTheme(
    <WasiyyahBequestCard bequest={bequest(overrides)} currency={currency} {...handlers} />,
  );
  return handlers;
}

describe("WasiyyahBequestCard", () => {
  it("edits the beneficiary and purpose", async () => {
    const { onChange } = await renderCard({ purpose: undefined });
    await fireEvent.changeText(screen.getByDisplayValue("Zayd"), "Umar");
    expect(onChange).toHaveBeenLastCalledWith({ beneficiary: "Umar" });
    const purpose = screen.getByLabelText("Purpose (optional)");
    expect(purpose.props.value).toBe("");
    await fireEvent.changeText(purpose, "Education");
    expect(onChange).toHaveBeenLastCalledWith({ purpose: "Education" });
  });

  it("switching to charity clears the heir fields", async () => {
    const { onChange } = await renderCard();
    await fireEvent.press(screen.getByText("Charity / cause"));
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "charity",
      isHeir: false,
      heirType: undefined,
      heirAcknowledged: undefined,
    });
  });

  it("switching back to a person keeps the other fields", async () => {
    const { onChange } = await renderCard({ kind: "charity" });
    expect(screen.queryByText("This person is one of my heirs")).toBeNull();
    await fireEvent.press(screen.getByText("Person"));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "person" });
  });

  it("switches an amount bequest to a percentage starting at zero", async () => {
    const { onChange } = await renderCard({ amount: 250 }, "USD");
    await fireEvent.press(screen.getByText("Percent"));
    expect(onChange).toHaveBeenLastCalledWith({ percent: 0, amount: undefined });
  });

  it("edits the amount", async () => {
    const { onChange } = await renderCard({ amount: undefined }, "USD");
    await fireEvent.changeText(screen.getByLabelText("Amount", { exact: false }), "300");
    expect(onChange).toHaveBeenLastCalledWith({ amount: 300 });
  });

  it("switches a percentage back to an amount and edits the percent", async () => {
    const { onChange } = await renderCard({ amount: undefined, percent: 20 });
    const field = screen.getByLabelText("Percent of the net estate", { exact: false });
    await fireEvent.changeText(field, "25");
    expect(onChange).toHaveBeenLastCalledWith({ percent: 25 });
    await fireEvent.changeText(field, "");
    expect(onChange).toHaveBeenLastCalledWith({ percent: 0 });
    await fireEvent.press(screen.getByText("Amount"));
    expect(onChange).toHaveBeenLastCalledWith({ amount: undefined, percent: undefined });
  });

  it("marks a person as an heir", async () => {
    const { onChange } = await renderCard();
    await fireEvent(screen.getByRole("switch"), "valueChange", true);
    expect(onChange).toHaveBeenLastCalledWith({ isHeir: true });
  });

  it("unmarking an heir clears the relationship and acknowledgement", async () => {
    const { onChange } = await renderCard({
      isHeir: true,
      heirType: "son",
      heirAcknowledged: true,
    });
    const [isHeir] = screen.getAllByRole("switch");
    await fireEvent(isHeir, "valueChange", false);
    expect(onChange).toHaveBeenLastCalledWith({
      isHeir: false,
      heirType: undefined,
      heirAcknowledged: undefined,
    });
  });

  it("shows the heir relationship, warning and acknowledgement for an heir", async () => {
    const { onChange, onPickHeir } = await renderCard({ isHeir: true, heirType: "son" });
    expect(screen.getByText("Son")).toBeTruthy();
    expect(screen.getByText(/No bequest to an heir/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Relationship"));
    expect(onPickHeir).toHaveBeenCalled();
    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(2);
    const acknowledge = switches[1] as (typeof switches)[number];
    expect(acknowledge).not.toBeChecked();
    await fireEvent(acknowledge, "valueChange", true);
    expect(onChange).toHaveBeenLastCalledWith({ heirAcknowledged: true });
  });

  it("asks for the relationship until one is chosen", async () => {
    await renderCard({ isHeir: true });
    expect(screen.getByText("Choose the relationship")).toBeTruthy();
  });

  it("asks before removing and removes on confirm", async () => {
    const { onRemove } = await renderCard();
    await fireEvent.press(screen.getByRole("button", { name: "Remove this bequest" }));
    expect(screen.getByText("Remove this bequest?")).toBeTruthy();
    const confirms = screen.getAllByRole("button", { name: "Remove this bequest" });
    await fireEvent.press(confirms[confirms.length - 1] as (typeof confirms)[number]);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Remove this bequest?")).toBeNull();
  });

  it("keeps the bequest when removal is cancelled", async () => {
    const { onRemove } = await renderCard();
    await fireEvent.press(screen.getByRole("button", { name: "Remove this bequest" }));
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.queryByText("Remove this bequest?")).toBeNull();
  });
});
