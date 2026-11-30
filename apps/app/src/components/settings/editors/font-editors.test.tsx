import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { FontPreferences, UserPreferences } from "@munib-tracker/shared/types";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";

import { Fonts } from "@/constants/theme";
import en from "@/i18n/en.json";
import { ARABIC_FONT_OPTIONS } from "@/lib/reading-typography";
import * as registry from "@/lib/settings/registry";
import type { AnySettingDef } from "@/lib/settings/types";
import { preferencesStore } from "@/stores/preferences-store";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { ArabicTypefacePicker, FontPreview, ReadingSizeOverrides } from "./font-editors";

const mockLoadAsync = jest.fn<Promise<void>, [Record<string, unknown>]>(async () => undefined);
jest.mock("expo-font", () => ({
  loadAsync: (fonts: Record<string, unknown>) => mockLoadAsync(fonts),
}));

const realGetSetting = registry.getSetting;

/** Serve `id` with `patch` applied (e.g. a def without a subtitle). */
function patchDef(id: string, patch: Partial<AnySettingDef>) {
  jest.spyOn(registry, "getSetting").mockImplementation((x) => {
    const def = realGetSetting(x);
    return x === id && def ? { ...def, ...patch } : def;
  });
}

function fonts(patch: Partial<FontPreferences>): FontPreferences {
  return { ...DEFAULT_USER_PREFERENCES.fontPrefs, ...patch };
}

/** The theme provider hydrates prefs from storage on mount — seed them after it. */
async function renderWithPrefs(ui: ReactElement, prefs: Partial<UserPreferences> = {}) {
  await renderWithTheme(ui);
  await setPreferences(prefs);
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockLoadAsync.mockClear();
  mockLoadAsync.mockImplementation(async () => undefined);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("ArabicTypefacePicker", () => {
  it("lists every typeface, marks the current one and registers the picker fonts", async () => {
    await renderWithPrefs(<ArabicTypefacePicker settingId="fonts.arabicTypeface" />, {
      fontPrefs: fonts({ arabic: { family: "amiri" } }),
    });

    expect(screen.getByText(en.fonts.arabicFamilyTitle)).toBeTruthy();
    expect(screen.getByText(en.fonts.arabicFamilyHint)).toBeTruthy();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(5);
    expect(
      screen.getByRole("radio", { name: en.fonts.arabicFamily.amiri }).props.accessibilityState,
    ).toEqual(expect.objectContaining({ selected: true }));
    // One live sample, drawn in the chosen face.
    expect(
      flattenStyle(screen.getByText("بِسْمِ اللَّهِ", { includeHiddenElements: true }).props.style)
        .fontFamily,
    ).toBe("Amiri");
    await waitFor(() => expect(mockLoadAsync).toHaveBeenCalledTimes(1));
    expect(Object.keys(mockLoadAsync.mock.calls[0][0]).length).toBeGreaterThan(0);
  });

  it("writes a new typeface through the setting", async () => {
    await renderWithPrefs(<ArabicTypefacePicker settingId="fonts.arabicTypeface" />);

    await fireEvent.press(screen.getByRole("radio", { name: en.fonts.arabicFamily.scheherazade }));

    await waitFor(() =>
      expect(preferencesStore.getState().prefs.fontPrefs.arabic.family).toBe("scheherazade"),
    );
  });

  it("keeps the system face when the font files fail to load", async () => {
    mockLoadAsync.mockRejectedValue(new Error("no fonts"));
    await renderWithPrefs(<ArabicTypefacePicker settingId="fonts.arabicTypeface" />);

    await waitFor(() => expect(mockLoadAsync).toHaveBeenCalled());
    expect(screen.getAllByRole("radio")).toHaveLength(5);
  });

  it("draws a typeface without its own family in the theme's serif face", async () => {
    // `ArabicFontOption.fontFamily` is optional: `undefined` means "the theme serif".
    ARABIC_FONT_OPTIONS.push({
      id: "bare",
      labelKey: "fonts.arabicFamily.system",
      lineHeightRatio: 2,
    });
    try {
      patchDef("fonts.arabicTypeface", { read: () => "bare" });
      await renderWithPrefs(<ArabicTypefacePicker settingId="fonts.arabicTypeface" />);

      const sample = screen.getByText("بِسْمِ اللَّهِ", { includeHiddenElements: true });
      expect(flattenStyle(sample.props.style).fontFamily).toBe(Fonts.serif);
    } finally {
      ARABIC_FONT_OPTIONS.pop();
    }
  });

  it("omits the hint when the setting has no subtitle", async () => {
    patchDef("fonts.arabicTypeface", { subtitleKey: undefined });
    await renderWithPrefs(<ArabicTypefacePicker settingId="fonts.arabicTypeface" />);

    expect(screen.getByText(en.fonts.arabicFamilyTitle)).toBeTruthy();
    expect(screen.queryByText(en.fonts.arabicFamilyHint)).toBeNull();
  });
});

describe("FontPreview", () => {
  it("falls back to the default sizes (28 / 16)", async () => {
    await renderWithPrefs(<FontPreview />);

    expect(flattenStyle(screen.getByText("سُبْحَانَ اللَّهِ وَبِحَمْدِهِ").props.style).fontSize).toBe(28);
    const sample = flattenStyle(screen.getByText(en.fonts.sampleTranslation).props.style);
    expect(sample).toEqual(expect.objectContaining({ fontSize: 16, lineHeight: 24 }));
  });

  it("previews the chosen sizes", async () => {
    await renderWithPrefs(<FontPreview />, {
      fontPrefs: fonts({ arabic: { size: 36 }, translation: { size: 18 } }),
    });

    expect(screen.getByText(en.fonts.preview)).toBeTruthy();
    expect(flattenStyle(screen.getByText(en.fonts.sampleTranslation).props.style).fontSize).toBe(
      18,
    );
  });
});

describe("ReadingSizeOverrides", () => {
  it("shows every surface at the default size, disabled, when nothing is customised", async () => {
    await renderWithPrefs(<ReadingSizeOverrides />);

    expect(screen.getByText(en.settingsPanel.perScreenSizesSub)).toBeTruthy();
    expect(screen.getAllByText(en.reading.sizeDefault)).toHaveLength(14);
    expect(screen.queryByText(en.settingsPanel.tapToReset)).toBeNull();
  });

  it("labels signed deltas, treats a zero delta as default, and resets one surface on tap", async () => {
    await renderWithPrefs(<ReadingSizeOverrides />, {
      fontPrefs: fonts({
        readingOverrides: {
          quran: { arabicDelta: 2, textDelta: -1 },
          hadith: { textDelta: 3 },
          jannah: { arabicDelta: -2 },
          battles: { arabicDelta: 0, textDelta: 0 },
          taharah: {},
        },
      }),
    });

    const label = (arabic: string, text: string) =>
      en.settingsPanel.sizeDeltas.replace("{{arabic}}", arabic).replace("{{text}}", text);
    expect(screen.getByText(label("+2", "-1"))).toBeTruthy();
    expect(screen.getByText(label("0", "+3"))).toBeTruthy();
    expect(screen.getByText(label("-2", "0"))).toBeTruthy();
    expect(screen.getAllByText(en.settingsPanel.tapToReset)).toHaveLength(3);
    expect(screen.getAllByText(en.reading.sizeDefault)).toHaveLength(11);

    await fireEvent.press(screen.getByText(label("+2", "-1")));

    await waitFor(() =>
      expect(preferencesStore.getState().prefs.fontPrefs.readingOverrides).not.toHaveProperty(
        "quran",
      ),
    );
    expect(preferencesStore.getState().prefs.fontPrefs.readingOverrides).toHaveProperty("hadith");
  });
});
