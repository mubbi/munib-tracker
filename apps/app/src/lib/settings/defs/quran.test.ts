import { MUSHAF_LAYOUT_IDS } from "@munib-tracker/shared/constants";

import { DEFAULT_QURAN_PREFS } from "@/db/repositories/quran-repository";
import { DEFAULT_RECITER_DIR } from "@/lib/quran-audio";
import { DEFAULT_COMPANION_PREFS } from "@/lib/quran-companion/prefs";
import { pronunciationCalibrationStore } from "@/stores/pronunciation-calibration-store";
import { defined } from "@/test-support/assert";
import { resetSettingsStores } from "@/test-support/settings";

import { getSettingsSnapshot } from "../snapshot";
import type { AnySettingDef, SettingsSnapshot } from "../types";
import { QURAN_SETTINGS } from "./quran";

const t = ((key: string) => key) as never;

function def(id: string): AnySettingDef {
  return defined(
    QURAN_SETTINGS.find((d) => d.id === id),
    id,
  );
}

/** Snapshot with only the Qur'an / practice slices that a read touches. */
function snap(
  quran: Record<string, unknown> = {},
  companion: Record<string, unknown> = {},
): SettingsSnapshot {
  return { quran, companion } as unknown as SettingsSnapshot;
}

const quranPrefs = () => getSettingsSnapshot().quran;
const companionPrefs = () => getSettingsSnapshot().companion;

beforeEach(resetSettingsStores);

describe("Qur'an reading settings", () => {
  it("layout reads the stored layout (ayah when unset), writes it and summarises each value", async () => {
    const layout = def("quran.reader.layout");
    expect(layout.read(snap({ readerLayout: "mushaf" }))).toBe("mushaf");
    expect(layout.read(snap({}))).toBe("ayah");
    await layout.write("page");
    expect(quranPrefs().readerLayout).toBe("page");
    expect(layout.summary?.("page", t)).toBe("quran.layoutPage");
    expect(layout.summary?.("mushaf", t)).toBe("quran.layoutMushaf");
    expect(layout.summary?.("ayah", t)).toBe("quran.layoutAyah");
  });

  it("translation reads the first preferred id (default when none) and writes a single id", async () => {
    const translation = def("quran.reader.translation");
    expect(translation.read(snap({ preferredTranslationIds: ["ur.x", "en.y"] }))).toBe("ur.x");
    expect(translation.read(snap({ preferredTranslationIds: [] }))).toBe(
      DEFAULT_QURAN_PREFS.preferredTranslationIds[0],
    );
    await translation.write("ur.jalandhry");
    expect(quranPrefs().preferredTranslationIds).toEqual(["ur.jalandhry"]);
  });

  it.each([
    ["quran.reader.secondTranslation", "secondaryTranslationId"],
    ["quran.reader.tafsir", "preferredTafsirId"],
  ] as const)("%s stores an id and clears it with an empty value", async (id, field) => {
    const setting = def(id);
    expect(setting.read(snap({ [field]: "ar.x" }))).toBe("ar.x");
    expect(setting.read(snap({}))).toBe("");
    await setting.write("ar.x");
    expect(quranPrefs()[field]).toBe("ar.x");
    await setting.write("");
    expect(quranPrefs()[field]).toBeUndefined();
  });

  it.each([
    ["quran.reader.wordByWord", "showWordByWord"],
    ["quran.reader.tajweed", "showTajweed"],
  ] as const)("%s toggles %s (default when unset)", async (id, field) => {
    const toggle = def(id);
    expect(toggle.read(snap({ [field]: true }))).toBe(true);
    expect(toggle.read(snap({}))).toBe(DEFAULT_QURAN_PREFS[field]);
    await toggle.write(true);
    expect(quranPrefs()[field]).toBe(true);
    expect(toggle.summary?.(true, t)).toBe("common.on");
  });

  describe("Indo-Pak script and mushaf layout", () => {
    const PACK_URL = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
    afterEach(() => {
      if (PACK_URL === undefined) delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
      else process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = PACK_URL;
    });

    it.each(["quran.reader.script", "quran.reader.mushafLayout"])(
      "%s is offered only in builds that host the pack",
      (id) => {
        delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
        expect(def(id).available?.({} as never)).toBe(false);
        process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = "https://cdn.jsdelivr.net/gh/o/r@v1/";
        expect(def(id).available?.({} as never)).toBe(true);
      },
    );

    it("script reads Uthmani when unset, writes and summarizes each value", async () => {
      const script = def("quran.reader.script");
      expect(script.read(snap({}))).toBe("uthmani");
      await script.write("indopak");
      expect(quranPrefs().arabicScript).toBe("indopak");
      expect(script.summary?.("indopak", t)).toBe("quran.script.indopak");
      expect(script.summary?.("uthmani", t)).toBe("quran.script.uthmani");
      expect(script.summary?.("imlaei", t)).toBe("quran.script.imlaei");
    });

    it("mushaf layout reads Madani 15 when unset, writes and summarizes each layout", async () => {
      process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = "https://cdn.jsdelivr.net/gh/o/r@v1";
      const layout = def("quran.reader.mushafLayout");
      expect(layout.read(snap({}))).toBe("madani-15");
      expect(layout.read(snap({ mushafLayout: "indopak-9" }))).toBe("indopak-9");
      await layout.write("indopak-13");
      expect(quranPrefs().mushafLayout).toBe("indopak-13");
      expect(layout.summary?.("indopak-16", t)).toBe("quran.mushafLayout.indopak16");
      expect(layout.summary?.("unknown", t)).toBe("quran.mushafLayout.madani15");
    });

    it("mushaf layout offers only the prints this build and device can draw", () => {
      const values = () => {
        const { control, read } = def("quran.reader.mushafLayout");
        if (control.kind !== "choice") throw new Error("expected a choice control");
        return { ids: control.options.map((o) => o.value), read };
      };
      delete process.env.EXPO_PUBLIC_INDOPAK_PACK_URL;
      expect(values().ids).toEqual(["madani-15"]);
      // A synced print this build can't open reads as Madani.
      expect(values().read(snap({ mushafLayout: "indopak-15" }))).toBe("madani-15");

      // Jest runs as iOS, which draws the OpenType-SVG tajweed print: every print is offered.
      process.env.EXPO_PUBLIC_INDOPAK_PACK_URL = "https://cdn.jsdelivr.net/gh/o/r@v1";
      expect(values().ids).toEqual(MUSHAF_LAYOUT_IDS);
    });
  });
});

describe("Qur'an recitation settings", () => {
  it("reciter writes the dir and summarises with the reciter name (raw dir when unknown)", async () => {
    const reciter = def("quran.recitation.reciter");
    await reciter.write("Husary_128kbps");
    expect(reciter.read(getSettingsSnapshot())).toBe("Husary_128kbps");
    expect(reciter.summary?.("Husary_128kbps", t)).toBe("Mahmoud Khalil Al-Husary");
    expect(reciter.summary?.("Unknown_dir", t)).toBe("Unknown_dir");
    expect(reciter.defaultValue).toBe(DEFAULT_RECITER_DIR);
  });

  it("translation audio reads off by default, writes and summarizes both values", async () => {
    const audio = def("quran.recitation.translationAudio");
    expect(audio.read(snap({}))).toBe("off");
    await audio.write("after");
    expect(audio.read(getSettingsSnapshot())).toBe("after");
    expect(audio.summary?.("after", t)).toBe("quran.playback.translationAfter");
    expect(audio.summary?.("off", t)).toBe("quran.playback.translationOff");
    expect(audio.available?.({ tv: true } as never)).toBe(false);
    expect(audio.available?.({ tv: false } as never)).toBe(true);
  });

  it("repeat reads off by default, writes and summarises every mode", async () => {
    const repeat = def("quran.recitation.repeat");
    expect(repeat.read(snap({}))).toBe("off");
    await repeat.write("verse");
    expect(repeat.read(getSettingsSnapshot())).toBe("verse");
    expect(["verse", "surah", "range", "off"].map((v) => repeat.summary?.(v, t))).toEqual([
      "quran.playback.repeatVerse",
      "quran.playback.repeatSurah",
      "quran.playback.repeatRange",
      "quran.playback.repeatOff",
    ]);
  });

  it("repeat range is written through the registry but never offered", async () => {
    const range = def("quran.recitation.repeatRange");
    await range.write({ start: 2, end: 5 });
    expect(range.read(getSettingsSnapshot())).toEqual({ start: 2, end: 5 });
    expect(quranPrefs().repeatRange).toEqual({ start: 2, end: 5 });
    expect(range.available?.({ tv: false } as never)).toBe(false);
  });
});

describe("Qur'an practice settings", () => {
  it("practice view writes and summarizes each layout", async () => {
    const view = def("quran.practice.practiceView");
    await view.write("mushaf");
    expect(companionPrefs().practiceView).toBe("mushaf");
    expect(view.read(getSettingsSnapshot())).toBe("mushaf");
    expect(view.summary?.("page", t)).toBe("quran.layoutPage");
    expect(view.summary?.("mushaf", t)).toBe("quran.layoutMushaf");
    expect(view.summary?.("ayah", t)).toBe("quran.layoutAyah");
  });

  it("range preset writes and summarises", async () => {
    const range = def("quran.practice.rangePreset");
    await range.write("surah");
    expect(companionPrefs().rangePreset).toBe("surah");
    expect(range.read(getSettingsSnapshot())).toBe("surah");
    expect(range.summary?.("next5", t)).toBe("quranCompanion.range.next5");
  });

  it("practice fields read and write the companion prefs and hide on TV", async () => {
    const limit = def("quran.practice.dailyRevisionLimit");
    expect(limit.read(getSettingsSnapshot())).toBe(DEFAULT_COMPANION_PREFS.dailyRevisionLimit);
    await limit.write(20);
    expect(companionPrefs().dailyRevisionLimit).toBe(20);
    expect(limit.available?.({ tv: true } as never)).toBe(false);
    expect(limit.available?.({ tv: false } as never)).toBe(true);
  });

  it.each(["feedCoachingFromAssessment", "tajweedInRevisionReminder", "logToReadingLog"] as const)(
    "%s defaults on when unset and writes false",
    async (field) => {
      const setting = def(`quran.practice.${field}`);
      expect(setting.read(snap({}, {}))).toBe(true);
      expect(setting.read(snap({}, { [field]: false }))).toBe(false);
      await setting.write(false);
      expect(companionPrefs()[field]).toBe(false);
    },
  );

  it("the calibration action clears this device's calibration", async () => {
    const clear = jest.spyOn(pronunciationCalibrationStore.getState(), "clear");
    clear.mockResolvedValue(undefined);
    const action = def("quran.practice.pronunciationCalibration");
    if (action.control.kind !== "action") throw new Error("expected an action control");
    await action.control.run();
    expect(clear).toHaveBeenCalledTimes(1);
    clear.mockRestore();
  });

  it("practice and notes-export rows hide on TV", () => {
    for (const id of [
      "quran.practice.practiceView",
      "quran.practice.rangePreset",
      "quran.practice.feedCoachingFromAssessment",
      "quran.practice.tajweedInRevisionReminder",
      "quran.practice.logToReadingLog",
      "quran.practice.open",
      "quran.practice.pronunciation",
      "quran.practice.microphone",
      "quran.practice.pronunciationCalibration",
      "quran.notes.export",
    ]) {
      expect(def(id).available?.({ tv: true } as never)).toBe(false);
      expect(def(id).available?.({ tv: false } as never)).toBe(true);
    }
  });
});
