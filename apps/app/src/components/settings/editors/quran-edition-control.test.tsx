import { QURAN_TAFSIR_EDITIONS } from "@munib-tracker/shared/i18n";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { TafsirPickerSheet } from "@/components/quran/tafsir-picker-sheet";
import { TranslationPickerSheet } from "@/components/quran/translation-picker-sheet";
import en from "@/i18n/en.json";
import { ALL_QURAN_TRANSLATIONS } from "@/lib/quran-translation-options";
import * as registry from "@/lib/settings/registry";
import { readSetting, setSetting } from "@/lib/settings/shortcuts";
import type { AnySettingDef } from "@/lib/settings/types";
import { lastProps } from "@/test-support/mock-calls";
import { renderWithTheme } from "@/test-support/render";
import { resetSettingsStores } from "@/test-support/settings";

import { QuranEditionControl } from "./quran-edition-control";

jest.mock("@/components/quran/tafsir-picker-sheet", () => ({
  TafsirPickerSheet: jest.fn(() => null),
}));
jest.mock("@/components/quran/translation-picker-sheet", () => ({
  TranslationPickerSheet: jest.fn(() => null),
}));

const TRANSLATION = "quran.reader.translation";
const SECOND = "quran.reader.secondTranslation";
const TAFSIR = "quran.reader.tafsir";

const realGetSetting = registry.getSetting;

function patchDef(id: string, patch: Partial<AnySettingDef>) {
  jest.spyOn(registry, "getSetting").mockImplementation((x) => {
    const def = realGetSetting(x);
    return x === id && def ? { ...def, ...patch } : def;
  });
}

function first<T>(list: readonly T[]): T {
  const item = list[0];
  if (!item) throw new Error("empty list");
  return item;
}

beforeEach(async () => {
  jest.mocked(TafsirPickerSheet).mockClear();
  jest.mocked(TranslationPickerSheet).mockClear();
  await resetSettingsStores();
});

afterEach(() => jest.restoreAllMocks());

describe("QuranEditionControl", () => {
  it("shows the primary translation's name and opens its picker without a None choice", async () => {
    const edition = first(ALL_QURAN_TRANSLATIONS);
    await act(async () => setSetting(TRANSLATION, edition.id));
    await renderWithTheme(<QuranEditionControl settingId={TRANSLATION} />);

    expect(screen.getByText(en.quran.translation)).toBeTruthy();
    expect(screen.getByText(edition.name)).toBeTruthy();
    expect(TafsirPickerSheet).not.toHaveBeenCalled();
    expect(lastProps(TranslationPickerSheet)).toMatchObject({
      visible: false,
      allowNone: false,
      selectedId: edition.id,
      title: en.quran.translation,
    });

    await fireEvent.press(screen.getByText(en.quran.translation));
    expect(lastProps(TranslationPickerSheet).visible).toBe(true);

    await act(async () => lastProps(TranslationPickerSheet).onClose());
    expect(lastProps(TranslationPickerSheet).visible).toBe(false);
  });

  it("writes the edition picked in the sheet", async () => {
    const edition = ALL_QURAN_TRANSLATIONS[1] ?? first(ALL_QURAN_TRANSLATIONS);
    await renderWithTheme(<QuranEditionControl settingId={TRANSLATION} />);

    await act(async () => lastProps(TranslationPickerSheet).onSelect(edition.id));

    await waitFor(() => expect(readSetting<string>(TRANSLATION)).toBe(edition.id));
  });

  it("falls back to the raw id for an edition it doesn't know", async () => {
    await act(async () => setSetting(TRANSLATION, "custom-edition"));
    await renderWithTheme(<QuranEditionControl settingId={TRANSLATION} />);
    expect(screen.getByText("custom-edition")).toBeTruthy();
  });

  it("offers None for the second translation and shows it when unset", async () => {
    await renderWithTheme(<QuranEditionControl settingId={SECOND} />);
    expect(screen.getByText(en.settingsPanel.secondTranslation)).toBeTruthy();
    expect(screen.getByText(en.settingsPanel.none)).toBeTruthy();
    expect(lastProps(TranslationPickerSheet).allowNone).toBe(true);
  });

  it("uses the tafsir picker for the tafsir setting", async () => {
    const tafsir = first(QURAN_TAFSIR_EDITIONS);
    await act(async () => setSetting(TAFSIR, tafsir.id));
    await renderWithTheme(<QuranEditionControl settingId={TAFSIR} />);

    expect(screen.getByText(tafsir.name)).toBeTruthy();
    expect(TranslationPickerSheet).not.toHaveBeenCalled();
    expect(lastProps(TafsirPickerSheet)).toMatchObject({ allowNone: true, selectedId: tafsir.id });

    await fireEvent.press(screen.getByText(en.quran.tafsir));
    expect(lastProps(TafsirPickerSheet).visible).toBe(true);
    await act(async () => lastProps(TafsirPickerSheet).onSelect(""));
    await waitFor(() => expect(readSetting<string>(TAFSIR)).toBe(""));
    await act(async () => lastProps(TafsirPickerSheet).onClose());
    expect(lastProps(TafsirPickerSheet).visible).toBe(false);
  });

  it("shows an unknown tafsir by its id", async () => {
    await act(async () => setSetting(TAFSIR, "tafsir-x"));
    await renderWithTheme(<QuranEditionControl settingId={TAFSIR} />);
    expect(screen.getByText("tafsir-x")).toBeTruthy();
  });

  it("shows the setting's subtitle when it has one", async () => {
    patchDef(SECOND, { subtitleKey: "notif.adhanSub" });
    await renderWithTheme(<QuranEditionControl settingId={SECOND} />);
    expect(screen.getByText(en.notif.adhanSub)).toBeTruthy();
  });
});
