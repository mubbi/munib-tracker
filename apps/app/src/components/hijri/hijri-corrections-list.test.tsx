import type { HijriAdjustment } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { HijriCorrectionsList } from "@/components/hijri/hijri-corrections-list";
import { PreferencesRepository } from "@/db";
import i18n from "@/i18n";
import { setHijriObserver } from "@/lib/hijri";
import { setHijriMonthStart } from "@/lib/hijri-adjustment-actions";
import { preferencesStore } from "@/stores/preferences-store";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/hijri-adjustment-actions", () => ({
  setHijriMonthStart: jest.fn(async () => {}),
}));

/** Calls the component as a plain function, so its `= {}` default props apply. */
function BareHost() {
  return HijriCorrectionsList();
}

const UPDATED_AT = "2026-11-23T00:00:00.000Z";

async function setAdjustment(hijriAdjustment: HijriAdjustment | undefined) {
  await act(async () => {
    // Persisted too: the theme provider re-reads the stored blob on mount.
    const prefs = await PreferencesRepository.update({ hijriAdjustment });
    preferencesStore.setState({ isReady: true, prefs: { ...prefs, hijriAdjustment } });
  });
}

/** Umm al-Qura: 1 Ramadan 1445 = 11 March 2024 (Sha'ban 1445 had 29 days). */
const ramadanStartingOn = (date: string): HijriAdjustment => ({
  offsetDays: 0,
  monthStarts: { "1445-09": date },
  updatedAt: UPDATED_AT,
});

beforeEach(async () => {
  setHijriObserver(null);
  await setAdjustment(undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("HijriCorrectionsList", () => {
  it("renders nothing without corrections", async () => {
    await renderWithTheme(<HijriCorrectionsList title="Month corrections" />);
    expect(screen.queryByText("Month corrections")).toBeNull();
  });

  it("removes a correction", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-12"));
    await renderWithTheme(<HijriCorrectionsList title="Month corrections" />);
    expect(screen.getByText("Month corrections")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Remove the correction for Ramadan 1445 AH"));
    expect(setHijriMonthStart).toHaveBeenCalledWith(1445, 9, null);
  });

  it("lists the months whose length a correction moved", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-12"));
    await renderWithTheme(<HijriCorrectionsList />);
    expect(screen.getByText("Ramadan 1445 AH")).toBeTruthy();
    expect(screen.getByText(/^Started on /)).toBeTruthy();
    expect(screen.getByText("Also changes the length of: Sha'ban 1445 AH (30 days)")).toBeTruthy();
  });

  it("a correction matching the prediction moves no other month", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-11"));
    await renderWithTheme(<HijriCorrectionsList />);
    expect(screen.getByText("Ramadan 1445 AH")).toBeTruthy();
    expect(screen.queryByText(/Also changes the length of/)).toBeNull();
  });

  it("explains a correction that couldn't apply (more than two days off)", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-20"));
    await renderWithTheme(<HijriCorrectionsList />);
    expect(
      screen.getByText(/^Not applied \(.+\): it would make a month shorter than 29/),
    ).toBeTruthy();
    expect(screen.queryByText(/^Started on /)).toBeNull();
  });

  it("omits the heading when no title is given", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-12"));
    await renderWithTheme(<HijriCorrectionsList />);
    expect(screen.queryByText("Month corrections")).toBeNull();
    expect(screen.getByLabelText("Remove the correction for Ramadan 1445 AH")).toBeTruthy();
  });

  it("can be rendered without any props object", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-12"));
    await renderWithTheme(<BareHost />);
    expect(screen.getByText("Ramadan 1445 AH")).toBeTruthy();
  });

  it("falls back to English month names when i18n has no language yet", async () => {
    await setAdjustment(ramadanStartingOn("2024-03-12"));
    jest.replaceProperty(i18n, "language", undefined as unknown as string);
    await renderWithTheme(<HijriCorrectionsList />);
    expect(screen.getByText("Ramadan 1445 AH")).toBeTruthy();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("lists corrections without remove buttons (read-only)", async () => {
      await setAdjustment(ramadanStartingOn("2024-03-12"));
      await renderWithTheme(<HijriCorrectionsList title="Month corrections" />);
      expect(screen.getByText("Month corrections")).toBeTruthy();
      expect(screen.getByText("Ramadan 1445 AH")).toBeTruthy();
      expect(screen.queryByLabelText("Remove the correction for Ramadan 1445 AH")).toBeNull();
    });
  });
});
