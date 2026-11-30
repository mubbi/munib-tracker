import { act, fireEvent, screen } from "@testing-library/react-native";
import { CurrencyPickerSheet } from "@/components/zakat/currency-picker-sheet";
import en from "@/i18n/en.json";
import * as registry from "@/lib/settings/registry";
import type { AnySettingDef } from "@/lib/settings/types";
import { lastProps } from "@/test-support/mock-calls";
import { renderWithTheme } from "@/test-support/render";

import { OrderedListEditor } from "../ordered-list-editor";
import { DefaultCurrencyEditor, HijriDateEditor, LibraryOrderEditor } from "./region-editors";

jest.mock("@/components/hijri/hijri-date-settings-section", () => ({
  HijriDateSettingsSection: require("@/test-support/mocks/stub-component").stubComponent(
    "hijri-date-section",
  ),
}));
jest.mock("@/components/zakat/currency-picker-sheet", () => ({
  CurrencyPickerSheet: jest.fn(() => null),
}));
jest.mock("../ordered-list-editor", () => ({ OrderedListEditor: jest.fn(() => null) }));

const CURRENCY = "language.defaultCurrency";
const LIBRARY = "appearance.libraryOrder";
const realGetSetting = registry.getSetting;
const mockWrite = jest.fn(async () => undefined);

/** Serve `id` with `patch`, writing into `mockWrite`. */
function serveDef(id: string, patch: Partial<AnySettingDef> = {}) {
  jest.spyOn(registry, "getSetting").mockImplementation((x) => {
    const def = realGetSetting(x);
    return x === id && def ? { ...def, write: mockWrite, sideEffects: [], ...patch } : def;
  });
}

beforeEach(() => {
  mockWrite.mockClear();
  jest.mocked(CurrencyPickerSheet).mockClear();
  jest.mocked(OrderedListEditor).mockClear();
});

afterEach(() => jest.restoreAllMocks());

describe("HijriDateEditor", () => {
  it("renders the Hijri feature's settings section", async () => {
    await renderWithTheme(<HijriDateEditor />);
    expect(screen.getByText("hijri-date-section")).toBeTruthy();
  });
});

describe("DefaultCurrencyEditor", () => {
  it("shows the current currency and opens the picker", async () => {
    serveDef(CURRENCY, { read: () => "PKR" });
    await renderWithTheme(<DefaultCurrencyEditor settingId={CURRENCY} />);

    expect(screen.getByText(en.settingsStep4.money.currencySub)).toBeTruthy();
    expect(lastProps(CurrencyPickerSheet)).toEqual(
      expect.objectContaining({ visible: false, selectedCode: "PKR" }),
    );
    await fireEvent.press(
      screen.getByRole("button", { name: new RegExp(`^${en.settingsStep4.money.currency}, PKR`) }),
    );

    expect(lastProps(CurrencyPickerSheet).visible).toBe(true);
  });

  it("writes the picked currency and closes the sheet", async () => {
    serveDef(CURRENCY, { read: () => "USD" });
    await renderWithTheme(<DefaultCurrencyEditor settingId={CURRENCY} />);
    await fireEvent.press(screen.getByRole("button", { name: /USD/ }));

    await act(async () => lastProps(CurrencyPickerSheet).onSelect("EUR"));

    expect(mockWrite).toHaveBeenCalledWith("EUR");
    expect(lastProps(CurrencyPickerSheet).visible).toBe(false);
  });

  it("closes without writing on dismiss, and hides a missing subtitle", async () => {
    serveDef(CURRENCY, { read: () => "USD", subtitleKey: undefined });
    await renderWithTheme(<DefaultCurrencyEditor settingId={CURRENCY} />);
    expect(screen.queryByText(en.settingsStep4.money.currencySub)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: /USD/ }));

    await act(async () => lastProps(CurrencyPickerSheet).onClose());

    expect(lastProps(CurrencyPickerSheet).visible).toBe(false);
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe("LibraryOrderEditor", () => {
  it("lists the sections in the saved order with their titles, and writes a new order", async () => {
    serveDef(LIBRARY, { read: () => ["learn", "read"] });
    await renderWithTheme(<LibraryOrderEditor settingId={LIBRARY} />);

    expect(screen.getByText(en.settingsStep4.libraryOrder.title)).toBeTruthy();
    expect(screen.getByText(en.settingsStep4.libraryOrder.subtitle)).toBeTruthy();
    const props = lastProps(OrderedListEditor);
    expect(props.order.slice(0, 2)).toEqual(["learn", "read"]);
    expect(props.allIds).toEqual(props.order);
    expect(props.labelFor("learn")).toBe(en.library.learn);
    // An id the Library no longer has keeps its raw id as the label.
    expect(props.labelFor("retired")).toBe("retired");

    await act(async () => props.onChange(["read", "learn"]));
    expect(mockWrite).toHaveBeenCalledWith(["read", "learn"]);
  });

  it("hides the title inside a titled card and omits a missing subtitle", async () => {
    serveDef(LIBRARY, { subtitleKey: undefined });
    await renderWithTheme(<LibraryOrderEditor settingId={LIBRARY} hideTitle />);

    expect(screen.queryByText(en.settingsStep4.libraryOrder.title)).toBeNull();
    expect(screen.queryByText(en.settingsStep4.libraryOrder.subtitle)).toBeNull();
    expect(lastProps(OrderedListEditor).testID).toBe("library-order-editor");
  });
});
