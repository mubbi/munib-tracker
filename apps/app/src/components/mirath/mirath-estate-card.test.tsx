import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { useState } from "react";

import type { MirathEstateDraft } from "@/lib/mirath/estate";
import { renderWithTheme } from "@/test-support/render";

import { MirathEstateCard } from "./mirath-estate-card";

const mockUnlock = jest.fn(async () => true);
const mockReadDebts = jest.fn<Promise<number | null>, [string]>(async () => 0);

jest.mock("@/components/vault", () => ({
  useRequireVaultUnlock: () => ({ requireVaultUnlock: mockUnlock, unlockPrompt: null }),
}));
jest.mock("@/lib/mirath/debts-prefill", () => ({
  readOpenDebtsTotal: (currency: string) => mockReadDebts(currency),
}));
jest.mock("@/components/zakat/currency-picker-sheet", () => ({
  CurrencyPickerSheet: () => null,
}));

/** Holds the estate like the calculator does and exposes it for assertions. */
function Harness({
  initial = {},
  onEstate,
}: {
  initial?: MirathEstateDraft;
  onEstate: (estate: MirathEstateDraft) => void;
}) {
  const [estate, setEstate] = useState<MirathEstateDraft>(initial);
  onEstate(estate);
  return (
    <MirathEstateCard
      estate={estate}
      onEstateChange={setEstate}
      currency="USD"
      onCurrencyChange={jest.fn()}
    />
  );
}

async function setup(initial: MirathEstateDraft = {}) {
  let latest: MirathEstateDraft = initial;
  await renderWithTheme(
    <Harness
      initial={initial}
      onEstate={(estate) => {
        latest = estate;
      }}
    />,
  );
  await fireEvent.press(screen.getByRole("button", { name: "Estate (optional)" }));
  return { estate: () => latest };
}

const useDebts = () => fireEvent.press(screen.getByText("Use open debts from my debts record"));

beforeEach(() => {
  mockUnlock.mockReset().mockResolvedValue(true);
  mockReadDebts.mockReset().mockResolvedValue(0);
});

describe("MirathEstateCard", () => {
  it("reports each typed amount into the estate draft", async () => {
    const { estate } = await setup();
    await fireEvent.changeText(screen.getByLabelText("Total estate"), "1000");
    await fireEvent.changeText(screen.getByLabelText("Funeral costs"), "50");
    await fireEvent.changeText(screen.getByLabelText("Debts"), "75");
    await fireEvent.changeText(screen.getByLabelText("Bequests (wasiyyah)"), "200");
    expect(estate()).toEqual({ gross: 1000, funeral: 50, debts: 75, bequests: 200 });
  });

  it("fills debts from the open debts record", async () => {
    mockReadDebts.mockResolvedValue(250);
    const { estate } = await setup({ gross: 1000 });
    await useDebts();
    await waitFor(() => expect(estate()).toEqual({ gross: 1000, debts: 250 }));
    expect(mockReadDebts).toHaveBeenCalledWith("USD");
    expect(
      screen.getByText('Filled from your open "I owe" balance in this currency.'),
    ).toBeTruthy();
  });

  it("clears debts and says so when nothing is owed in this currency", async () => {
    const { estate } = await setup({ debts: 40 });
    await useDebts();
    expect(await screen.findByText("No open debts in this currency.")).toBeTruthy();
    expect(estate().debts).toBeUndefined();
  });

  it("explains when the debts record can't be read", async () => {
    mockReadDebts.mockResolvedValue(null);
    const { estate } = await setup({ debts: 40 });
    await useDebts();
    expect(await screen.findByText(/Couldn't read your debts record/)).toBeTruthy();
    expect(estate().debts).toBe(40);
  });

  it("does nothing when the vault stays locked", async () => {
    mockUnlock.mockResolvedValue(false);
    await setup();
    await useDebts();
    await waitFor(() => expect(mockUnlock).toHaveBeenCalledTimes(1));
    expect(mockReadDebts).not.toHaveBeenCalled();
    expect(screen.queryByText("No open debts in this currency.")).toBeNull();
  });
});
