import { act, fireEvent, screen } from "@testing-library/react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PrayerStatusSheet } from "@/components/prayer-status-sheet";
import { lastProps } from "@/test-support/mock-calls";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/components/prayer-combine-picker", () => ({ PrayerCombinePicker: () => null }));
// Stand-in so the Qaza prompt's callbacks can be reached while it is closed.
jest.mock("@/components/confirm-dialog", () => ({ ConfirmDialog: jest.fn(() => null) }));

const renderSheet = async () => {
  const onSelect = jest.fn();
  await renderWithTheme(
    <PrayerStatusSheet
      visible
      prayerId="fajr"
      prayerLabel="Fajr"
      currentStatus="pending"
      onSelect={onSelect}
      onSaveNotes={jest.fn()}
      onClose={jest.fn()}
    />,
  );
  return { onSelect };
};

const dialogProps = () => lastProps(jest.mocked(ConfirmDialog));

beforeEach(() => {
  resetExpoRouterMock();
  jest.mocked(ConfirmDialog).mockClear();
});

describe("PrayerStatusSheet Qaza prompt guard", () => {
  it("records nothing when the closed prompt still confirms", async () => {
    const { onSelect } = await renderSheet();
    expect(dialogProps().visible).toBe(false);

    await act(async () => {
      dialogProps().onConfirm();
    });

    expect(onSelect).not.toHaveBeenCalled();
    expect(dialogProps().visible).toBe(false);
  });

  it("records the pending status once, then ignores a repeat confirm", async () => {
    const { onSelect } = await renderSheet();
    await fireEvent.press(screen.getByRole("radio", { name: "Missed" }));
    expect(dialogProps().visible).toBe(true);

    await act(async () => {
      dialogProps().onConfirm();
    });
    await act(async () => {
      dialogProps().onCancel?.();
    });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("missed", { addToQaza: true });
    expect(dialogProps().visible).toBe(false);
  });
});
