import { devicePreferencesStore } from "@/stores/device-preferences-store";
import { preferencesStore } from "@/stores/preferences-store";
import { defined } from "@/test-support/assert";
import { resetSettingsStores } from "@/test-support/settings";

import { getSettingsSnapshot } from "../snapshot";
import type { AnySettingDef } from "../types";
import { APPEARANCE_SETTINGS } from "./appearance";

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as never;

function def(id: string): AnySettingDef {
  return defined(
    APPEARANCE_SETTINGS.find((d) => d.id === id),
    id,
  );
}

const prefs = () => preferencesStore.getState().prefs;
const read = (id: string) => def(id).read(getSettingsSnapshot());

beforeEach(resetSettingsStores);

describe("theme rows", () => {
  it("colour mode is stored and summarised for each mode", async () => {
    const theme = def("appearance.theme");
    await theme.write("light");
    expect(prefs().colorMode).toBe("light");
    expect(read("appearance.theme")).toBe("light");
    expect(theme.summary?.("light", t)).toBe("appearance.modeLight");
    expect(theme.summary?.("system", t)).toBe("appearance.modeSystem");
    expect(theme.summary?.("dark", t)).toBe("appearance.modeDark");
  });

  it("a custom hex accent overrides the preset; a preset clears the hex", async () => {
    const accent = def("appearance.accent");
    await accent.write("#12ab34");
    expect(prefs().customAccent).toBe("#12ab34");
    expect(read("appearance.accent")).toBe("#12ab34");
    await accent.write("teal");
    expect(prefs().customAccent).toBeUndefined();
    expect(prefs().accentColorId).toBe("teal");
    expect(read("appearance.accent")).toBe("teal");
    expect(accent.summary?.("#12ab34", t)).toBe("#12AB34");
    expect(accent.summary?.("teal", t)).toBe("teal");
  });

  it("app icon is a device preference summarised by its label", async () => {
    const icon = def("appearance.appIcon");
    await icon.write("classic");
    expect(devicePreferencesStore.getState().prefs.appIcon).toBe("classic");
    expect(read("appearance.appIcon")).toBe("classic");
    expect(icon.summary?.("classic", t)).toBe("appIcon.mode.classic");
  });
});

describe("home rows", () => {
  it("hidden home cards are stored and counted", async () => {
    const cards = def("appearance.homeCards");
    await cards.write(["weather", "rawatib-progress"]);
    expect(prefs().hiddenHomeModules).toEqual(["weather", "rawatib-progress"]);
    expect(read("appearance.homeCards")).toEqual(["weather", "rawatib-progress"]);
    expect(cards.summary?.([], t)).toBe("settingsPanel.allShown");
    expect(cards.summary?.(["a", "b"], t)).toBe('settingsPanel.hiddenCount:{"count":2}');
  });

  it("quick action order is stored; unset reads as the default order", async () => {
    const actions = def("appearance.quickActions");
    await actions.write(["qibla", "tasbeeh"]);
    expect(prefs().quickActionOrder).toEqual(["qibla", "tasbeeh"]);
    expect(actions.summary?.(undefined, t)).toBe("settingsPanel.allDefault");
    expect(actions.summary?.(["qibla"], t)).toBe('settingsPanel.customCount:{"count":1}');
  });

  it("library order is stored and summarised as custom or default", async () => {
    const order = def("appearance.libraryOrder");
    await order.write(["read", "track"]);
    expect(prefs().libraryMenuOrder).toEqual(["read", "track"]);
    expect(read("appearance.libraryOrder")).toEqual(["read", "track"]);
    expect(order.summary?.(undefined, t)).toBe("settingsPanel.allDefault");
    expect(order.summary?.([], t)).toBe("settingsPanel.allDefault");
    expect(order.summary?.(["read"], t)).toBe("settingsStep4.libraryOrder.custom");
  });
});

describe("extras", () => {
  it("weather effects toggle writes the weather prefs", async () => {
    const effects = def("appearance.weatherEffects");
    const next = !read("appearance.weatherEffects");
    await effects.write(next);
    expect(prefs().weatherPrefs.effectsEnabled).toBe(next);
  });

  it("qibla compass style is stored and summarised", async () => {
    const compass = def("appearance.qiblaCompass");
    await compass.write("mariner");
    expect(prefs().qiblaCompassStyle).toBe("mariner");
    expect(read("appearance.qiblaCompass")).toBe("mariner");
    expect(compass.summary?.("minimal", t)).toBe("qiblaStyles.designs.minimal.name");
  });
});

describe("reads with nothing stored", () => {
  const empty = (prefs: Record<string, unknown>) =>
    ({ prefs: { ...preferencesStore.getState().prefs, ...prefs }, device: {} }) as never;

  it("falls back to dark mode, the default accent and no hidden cards", () => {
    expect(def("appearance.theme").read(empty({ colorMode: undefined }))).toBe("dark");
    expect(
      def("appearance.accent").read(empty({ customAccent: undefined, accentColorId: "rose" })),
    ).toBe("rose");
    expect(
      typeof def("appearance.accent").read(
        empty({ customAccent: undefined, accentColorId: undefined }),
      ),
    ).toBe("string");
    expect(def("appearance.homeCards").read(empty({ hiddenHomeModules: undefined }))).toEqual([]);
    expect(def("appearance.quickActions").read(empty({ quickActionOrder: undefined }))).toBe(
      undefined,
    );
  });

  it("the app icon row needs a native phone with the icon module", () => {
    // Jest has no native icon module, so the row stays hidden even on phones.
    expect(def("appearance.appIcon").available?.({ native: true } as never)).toBe(false);
    expect(def("appearance.appIcon").available?.({ native: false } as never)).toBe(false);
  });
});
