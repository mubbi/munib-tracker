import { DEFAULT_NUMBER_FORMAT, NUMBER_FORMAT_OPTIONS } from "@/lib/format-currency";
import { saveHijriAdjustment } from "@/lib/hijri-adjustment-actions";
import { APP_LOCALES } from "@/lib/locale-display";
import { deviceCurrencyCode } from "@/lib/money-defaults";
import { preferencesStore } from "@/stores/preferences-store";

import { markSetupReviewed } from "../setup-checklist";
import type { AnySettingDef, SettingsSnapshot } from "../types";
import { hijriAdjustmentSummary, LANGUAGE_SETTINGS } from "./language";

jest.mock("@/lib/hijri-adjustment-actions", () => ({
  saveHijriAdjustment: jest.fn(async () => {}),
}));
jest.mock("../setup-checklist", () => ({ markSetupReviewed: jest.fn(async () => {}) }));
jest.mock("@/lib/money-defaults", () => ({
  deviceCurrencyCode: jest.fn(() => "PKR"),
  resolveDefaultCurrency: (preferred: string | undefined, fallback: string) =>
    preferred ?? fallback,
}));

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts && "value" in opts ? `${key}:${opts.value}` : key) as never;

function def(id: string): AnySettingDef {
  const found = LANGUAGE_SETTINGS.find((d) => d.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

const summary = (id: string, v: unknown) => def(id).summary?.(v as never, t);

function snap(prefs: Record<string, unknown>): SettingsSnapshot {
  return { prefs } as unknown as SettingsSnapshot;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("summaries", () => {
  it("names a locale and falls back to the raw code", () => {
    const first = APP_LOCALES[0];
    expect(summary("language.app", first?.code)).toBe(first?.name);
    expect(summary("language.translation", "xx")).toBe("xx");
  });

  it.each([
    ["language.timeFormat", "12", "timeFormat.option12"],
    ["language.timeFormat", "24", "timeFormat.option24"],
    ["language.defaultCalendar", "gregorian", "defaultCalendar.optionGregorian"],
    ["language.defaultCalendar", "hijri", "defaultCalendar.optionHijri"],
    ["language.temperatureUnit", "celsius", "weather.unitCelsius"],
    ["language.temperatureUnit", "fahrenheit", "weather.unitFahrenheit"],
    ["language.defaultCurrency", "EUR", "EUR"],
  ])("%s(%s) → %s", (id, value, expected) => {
    expect(summary(id, value)).toBe(expected);
  });

  it("labels a known number format and echoes an unknown one", () => {
    const option = NUMBER_FORMAT_OPTIONS[0];
    expect(summary("language.defaultNumberFormat", option?.id)).toBe(option?.label);
    expect(summary("language.defaultNumberFormat", "weird")).toBe("weird");
  });

  it("summarises the Hijri row", () => {
    expect(summary("language.hijriAdjustment", undefined)).toBe("settingsStep4.hijri.none");
  });
});

describe("hijriAdjustmentSummary", () => {
  it("shows a signed offset and the correction count", () => {
    expect(hijriAdjustmentSummary({ offsetDays: 1 } as never, t)).toBe(
      "settingsStep4.hijri.offset:+1",
    );
    expect(
      hijriAdjustmentSummary({ offsetDays: -1, monthStarts: { "1447-9": "x" } } as never, t),
    ).toBe("settingsStep4.hijri.offset:-1 · settingsStep4.hijri.corrections:1");
    expect(hijriAdjustmentSummary({ offsetDays: 0, monthStarts: {} } as never, t)).toBe(
      "settingsStep4.hijri.none",
    );
  });
});

describe("reads", () => {
  it("reads each plain field from the preferences snapshot", () => {
    const s = snap({
      locale: "ar",
      translationLocale: "ur",
      timeFormat: "12",
      defaultCalendar: "gregorian",
      weatherPrefs: { unit: "fahrenheit" },
      hijriAdjustment: { offsetDays: -1 },
    });
    expect(def("language.app").read(s)).toBe("ar");
    expect(def("language.translation").read(s)).toBe("ur");
    expect(def("language.timeFormat").read(s)).toBe("12");
    expect(def("language.defaultCalendar").read(s)).toBe("gregorian");
    expect(def("language.temperatureUnit").read(s)).toBe("fahrenheit");
    expect(def("language.hijriAdjustment").read(s)).toEqual({ offsetDays: -1 });
  });

  it("falls back to the default number format for a malformed value", () => {
    const d = def("language.defaultNumberFormat");
    expect(d.read(snap({ defaultNumberFormat: "nope" }))).toBe(DEFAULT_NUMBER_FORMAT);
    const valid = NUMBER_FORMAT_OPTIONS[1]?.id;
    expect(d.read(snap({ defaultNumberFormat: valid }))).toBe(valid);
  });

  it("resolves the currency against the device currency", () => {
    const d = def("language.defaultCurrency");
    expect(d.read(snap({}))).toBe("PKR");
    expect(d.read(snap({ defaultCurrency: "USD" }))).toBe("USD");
    expect(typeof d.defaultValue === "function" && d.defaultValue(snap({}))).toBe("PKR");
    expect(deviceCurrencyCode).toHaveBeenCalled();
  });

  it("defaults the translation language to the app language", () => {
    const d = def("language.translation");
    expect(typeof d.defaultValue === "function" && d.defaultValue(snap({ locale: "ur" }))).toBe(
      "ur",
    );
  });
});

describe("writes", () => {
  it("marks the language reviewed before switching locale", async () => {
    const setLocale = jest
      .spyOn(preferencesStore.getState(), "setLocale")
      .mockResolvedValue(undefined);
    await def("language.app").write("ar" as never);
    expect(markSetupReviewed).toHaveBeenCalledWith("language");
    expect(setLocale).toHaveBeenCalledWith("ar");
  });

  it("routes each value to its store", async () => {
    const update = jest.spyOn(preferencesStore.getState(), "update").mockResolvedValue(undefined);
    const setWeather = jest
      .spyOn(preferencesStore.getState(), "setWeatherPrefs")
      .mockResolvedValue(undefined);
    await def("language.translation").write("ur" as never);
    await def("language.timeFormat").write("12" as never);
    await def("language.defaultCalendar").write("gregorian" as never);
    await def("language.defaultCurrency").write("EUR" as never);
    await def("language.defaultNumberFormat").write("dot_comma" as never);
    await def("language.temperatureUnit").write("fahrenheit" as never);
    await def("language.hijriAdjustment").write({ offsetDays: 1 } as never);
    expect(update.mock.calls.map((c) => c[0])).toEqual([
      { translationLocale: "ur" },
      { timeFormat: "12" },
      { defaultCalendar: "gregorian" },
      { defaultCurrency: "EUR" },
      { defaultNumberFormat: "dot_comma" },
    ]);
    expect(setWeather).toHaveBeenCalledWith({ unit: "fahrenheit" });
    expect(saveHijriAdjustment).toHaveBeenCalledWith({ offsetDays: 1 });
  });
});
