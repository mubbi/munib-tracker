import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import { READING_SURFACE_IDS, type UserPreferences } from "@munib-tracker/shared/types";

import { DB_KEYS } from "@/db/keys";
import { PreferencesRepository } from "@/db/repositories/preferences-repository";
import { writeJSON } from "@/db/store";
import i18n from "@/i18n";
import { resolveReadingFontSizes } from "@/lib/reading-typography";
import {
  ARABIC_SIZES,
  clearReadingOverride,
  customSurfaceCount,
  FONT_SETTINGS,
  READING_SURFACE_TITLE_KEYS,
  READING_SURFACES,
  stepReadingOverride,
  TEXT_SIZES,
} from "@/lib/settings/defs/fonts";
import { getSettingsSnapshot } from "@/lib/settings/snapshot";
import type { AnySettingDef } from "@/lib/settings/types";
import { preferencesStore } from "@/stores/preferences-store";
import { defined } from "@/test-support/assert";
import { resetSettingsStores } from "@/test-support/settings";

describe("per-screen text size surfaces", () => {
  it("lists every shared reading surface, finance included (G-72)", () => {
    expect([...READING_SURFACES].sort()).toEqual([...READING_SURFACE_IDS].sort());
    expect(READING_SURFACE_TITLE_KEYS.finance).toBe("settingsPanel.surfaceFinance");
    expect(i18n.t(READING_SURFACE_TITLE_KEYS.finance)).toBe("Zakat & finance guides");
  });

  it("counts a finance override and ignores keys this build doesn't know", () => {
    const fontPrefs = {
      ...DEFAULT_USER_PREFERENCES.fontPrefs,
      readingOverrides: {
        finance: { arabicDelta: 2 },
        jannah: { arabicDelta: 0, textDelta: 0 },
        futureSurface: { arabicDelta: 4 },
      } as UserPreferences["fontPrefs"]["readingOverrides"],
    };
    expect(customSurfaceCount(fontPrefs)).toBe(1);
  });

  it("falls back to the global sizes when stored prefs have no finance entry", async () => {
    await writeJSON(DB_KEYS.userPreferences, {
      fontPrefs: {
        arabic: { size: 30 },
        translation: { size: 18 },
        readingOverrides: { jannah: { arabicDelta: -2, textDelta: -2 } },
      },
    });
    const prefs = await PreferencesRepository.get();

    expect(prefs.fontPrefs.readingOverrides?.finance).toBeUndefined();
    expect(resolveReadingFontSizes("finance", prefs.fontPrefs)).toEqual({
      arabic: 30,
      translation: 18,
      transliteration: 17,
    });
    expect(resolveReadingFontSizes("jannah", prefs.fontPrefs).arabic).toBe(28);
  });
});

describe("text & font setting rows", () => {
  const t = ((key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key) as never;
  const def = (id: string): AnySettingDef =>
    defined(
      FONT_SETTINGS.find((d) => d.id === id),
      id,
    );
  const fontPrefs = () => preferencesStore.getState().prefs.fontPrefs;
  const read = (id: string) => def(id).read(getSettingsSnapshot());

  beforeEach(resetSettingsStores);

  it("counts overrides that change only the text size, and skips empty ones", () => {
    const base = DEFAULT_USER_PREFERENCES.fontPrefs;
    expect(
      customSurfaceCount({
        ...base,
        readingOverrides: { quran: { textDelta: 2 }, hadith: {} },
      } as UserPreferences["fontPrefs"]),
    ).toBe(1);
    expect(customSurfaceCount({ ...base, readingOverrides: undefined })).toBe(0);
  });

  it("steps one surface bigger, then clears just that surface", async () => {
    await stepReadingOverride("hadith", 1);
    await stepReadingOverride("quran", 1);
    expect(fontPrefs().readingOverrides?.hadith?.arabicDelta).toBeGreaterThan(0);
    expect(read("fonts.perScreen")).toBe(2);
    await clearReadingOverride("hadith");
    expect(fontPrefs().readingOverrides?.hadith).toBeUndefined();
    expect(read("fonts.perScreen")).toBe(1);
  });

  it("per-screen sizes: writing 0 clears every override; other values change nothing", async () => {
    await stepReadingOverride("quran", -1);
    await def("fonts.perScreen").write(3);
    expect(read("fonts.perScreen")).toBe(1);
    await def("fonts.perScreen").write(0);
    expect(fontPrefs().readingOverrides).toEqual({});
    expect(def("fonts.perScreen").summary?.(0, t)).toBe("settingsPanel.allDefault");
    expect(def("fonts.perScreen").summary?.(2, t)).toBe('settingsPanel.customCount:{"count":2}');
  });

  it("reset all sizes clears every override", async () => {
    await stepReadingOverride("jannah", 1);
    const reset = def("fonts.resetAllSizes");
    if (reset.control.kind !== "action") throw new Error("expected an action");
    await reset.control.run();
    expect(fontPrefs().readingOverrides).toEqual({});
  });

  it("Arabic typeface is stored and summarised by its label (raw id when unknown)", async () => {
    const typeface = def("fonts.arabicTypeface");
    await typeface.write("amiri");
    expect(fontPrefs().arabic.family).toBe("amiri");
    expect(read("fonts.arabicTypeface")).toBe("amiri");
    expect(typeface.summary?.("amiri", t)).toBe("fonts.arabicFamily.amiri");
    expect(typeface.summary?.("retired-font", t)).toBe("retired-font");
  });

  it.each([
    ["fonts.arabicSize", "arabic", ARABIC_SIZES],
    ["fonts.translationSize", "translation", TEXT_SIZES],
  ] as const)("%s maps s/m/l to point sizes", async (id, field, table) => {
    const row = def(id);
    await row.write("l");
    expect(fontPrefs()[field].size).toBe(table.l);
    expect(read(id)).toBe("l");
    expect(row.summary?.("s", t)).toBe("fonts.small");
    expect(row.summary?.("xl", t)).toBe("fonts.medium");
  });

  it.each([
    ["fonts.reading.showTranslation", "showTranslation"],
    ["fonts.reading.showTransliteration", "showTransliteration"],
  ] as const)("%s writes the app-wide reading pair", async (id, field) => {
    await def(id).write(false);
    expect(preferencesStore.getState().prefs.readingDisplay?.[field]).toBe(false);
    expect(read(id)).toBe(false);
    await def(id).write(true);
    expect(read(id)).toBe(true);
  });

  it("a size outside the s/m/l steps reads as medium", async () => {
    const prefs = preferencesStore.getState().prefs;
    const snapshot = {
      prefs: {
        ...prefs,
        fontPrefs: { ...prefs.fontPrefs, arabic: { size: 31 }, translation: { size: undefined } },
      },
    } as never;
    expect(def("fonts.arabicSize").read(snapshot)).toBe("m");
    expect(def("fonts.translationSize").read(snapshot)).toBe("m");
    // No family stored ⇒ the default typeface.
    expect(def("fonts.arabicTypeface").read(snapshot)).toBe("system");
  });
});

it("an unset Arabic size reads as medium", () => {
  const prefs = preferencesStore.getState().prefs;
  const row = defined(
    FONT_SETTINGS.find((d) => d.id === "fonts.arabicSize"),
    "fonts.arabicSize",
  );
  expect(
    row.read({ prefs: { ...prefs, fontPrefs: { ...prefs.fontPrefs, arabic: {} } } } as never),
  ).toBe("m");
});
