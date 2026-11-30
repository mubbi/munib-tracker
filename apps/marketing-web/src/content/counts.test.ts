import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ADHKAR_COUNT,
  APP_LOCALE_COUNT,
  APPLE_WATCH_COMPLICATION_COUNT,
  DUA_COUNT,
  LEARN_SECTION_COUNTS as L,
  LEARN_LESSON_COUNT_FLOOR,
  LEARN_QUIZ_SECTION_COUNT,
  QURAN_TOTAL_AYAHS,
  QURAN_TRANSLATION_COUNT,
  TAFSIR_EDITION_COUNT,
  WIDGET_KIND_COUNT,
} from "@munib-tracker/shared/constants";
import { describe, expect, it } from "vitest";
import { STATS } from "@/components/stats-section";
import {
  getFeatureInventory,
  MUNIB_FEATURE_INVENTORY,
  SHIPPED_FEATURE_COUNT,
} from "@/content/munib-features";
import { LOCALES } from "@/i18n/routing";

/**
 * Every count in marketing copy must match the app. Numbers in copy are plain
 * literals (Western digits in every locale, `content/i18n/README.md` rule 7),
 * so each one is asserted here against the shared, data-pinned counts in
 * `@munib-tracker/shared/constants` (`content-counts.ts`, pinned to the content
 * by its own test) or, for native surfaces, against the app's registries.
 */

const APP = resolve(__dirname, "../../../app");

type Catalog = Record<string, unknown>;
function catalog(locale: string, namespace: string): Catalog {
  return JSON.parse(
    readFileSync(resolve(__dirname, `../messages/${locale}/${namespace}.json`), "utf8"),
  ) as Catalog;
}
function at(obj: Catalog, path: string): string {
  const value = path.split(".").reduce<unknown>((o, k) => (o as Catalog)?.[k], obj);
  if (typeof value !== "string") throw new Error(`No string at ${path}`);
  return value;
}
/** The whole numbers written in `text` (so "18" never matches inside "180"). */
function numbersIn(text: string): number[] {
  return (text.match(/\d+/g) ?? []).map(Number);
}

/** Catalog strings and the counts each must state, in every locale. */
const CLAIMS: ReadonlyArray<[namespace: string, path: string, counts: readonly number[]]> = [
  ["featuresHub", "sections.duas.items.0", [ADHKAR_COUNT]],
  ["featuresHub", "sections.creed.items.0", [L.aqeedah]],
  ["featuresHub", "sections.creed.items.2", [L.seerah]],
  ["featuresHub", "sections.creed.items.3", [L.battles]],
  ["featuresHub", "sections.creed.items.5", [LEARN_QUIZ_SECTION_COUNT]],
  ["featuresHub", "sections.hereafter.items.0", [L.jannah]],
  ["featuresHub", "sections.hereafter.items.1", [L.jahannam]],
  ["featuresHub", "sections.hereafter.items.2", [L.lastDay]],
  ["featuresHub", "sections.companions.items.0", [L.sahaba]],
  ["featuresHub", "sections.companions.items.1", [L.history]],
  ["featuresHub", "sections.companions.items.2", [L.learnDua, L.learnDuaOccasions]],
  ["featuresHub", "sections.companions.items.3", [L.newMuslim]],
  ["featuresHub", "sections.companions.items.4", [L.laylatAlQadr, L.eid, L.ruqyah, L.finance]],
  ["featuresHub", "sections.fiqh.items.0", [L.salahGuide]],
  ["featuresHub", "sections.fiqh.items.1", [L.taharah]],
  ["featuresHub", "sections.quran.items.1", [QURAN_TRANSLATION_COUNT - 2]],
  ["featuresHub", "sections.quran.items.2", [TAFSIR_EDITION_COUNT]],
  ["featuresHub", "sections.nativeSurfaces.items.0", [WIDGET_KIND_COUNT]],
  ["featuresHub", "sections.personalization.items.1", [APP_LOCALE_COUNT]],
  ["home", "learn.areas.aqeedah.meta", [L.aqeedah]],
  ["home", "learn.areas.seerah.meta", [L.seerah, L.battles]],
  ["home", "learn.areas.jannah.meta", [L.jannah]],
  ["home", "learn.areas.jahannam.meta", [L.jahannam]],
  ["home", "learn.areas.last_day.meta", [L.lastDay]],
  ["home", "learn.areas.learn_dua.meta", [L.learnDua, L.learnDuaOccasions]],
  ["learn", "areas.aqeedah.meta", [L.aqeedah]],
  ["learn", "areas.seerah.meta", [L.seerah, L.battles]],
  ["learn", "areas.jannah.meta", [L.jannah]],
  ["learn", "areas.jahannam.meta", [L.jahannam]],
  ["learn", "areas.lastDay.meta", [L.lastDay]],
  ["learn", "areas.salahGuide.meta", [L.salahGuide]],
  ["learn", "areas.taharah.meta", [L.taharah]],
  ["learn", "areas.sahaba.meta", [L.sahaba]],
  ["learn", "areas.history.meta", [L.history]],
  ["learn", "areas.learnDua.meta", [L.learnDua, L.learnDuaOccasions]],
  ["learn", "areas.newMuslim.meta", [L.newMuslim]],
  ["learn", "areas.laylatAlQadr.meta", [L.laylatAlQadr]],
  ["learn", "areas.eid.meta", [L.eid]],
  ["learn", "areas.ruqyah.meta", [L.ruqyah]],
  ["learn", "areas.finance.meta", [L.finance]],
  [
    "faq",
    "items.offline.answer",
    [ADHKAR_COUNT, LEARN_LESSON_COUNT_FLOOR, QURAN_TRANSLATION_COUNT, TAFSIR_EDITION_COUNT],
  ],
  ["faq", "items.teach.answer", [L.aqeedah, L.seerah, LEARN_QUIZ_SECTION_COUNT]],
  ["faq", "items.languages.answer", [APP_LOCALE_COUNT]],
  ["structuredData", "homeFeatures.library", [LEARN_LESSON_COUNT_FLOOR]],
];

describe("counts in marketing copy", () => {
  it.each(LOCALES)("%s catalogs state the verified counts", (locale) => {
    for (const [namespace, path, counts] of CLAIMS) {
      const found = numbersIn(at(catalog(locale, namespace), path));
      for (const n of counts) expect(found, `${locale}/${namespace}.${path}`).toContain(n);
    }
  });

  it.each(LOCALES)("%s about page states the library and language counts", (locale) => {
    const text = JSON.stringify(catalog(locale, "about"));
    expect(numbersIn(text)).toContain(LEARN_LESSON_COUNT_FLOOR);
    expect(numbersIn(text)).toContain(APP_LOCALE_COUNT);
  });

  it("the home stats come from the shared counts", () => {
    expect(Object.fromEntries(STATS.map((s) => [s.id, s.value]))).toEqual({
      ayahs: QURAN_TOTAL_AYAHS,
      library: LEARN_LESSON_COUNT_FLOOR,
      duas: DUA_COUNT,
      languages: APP_LOCALE_COUNT,
    });
  });
});

describe("native-surface counts match the app", () => {
  it("one quiz per counted Learn section", () => {
    const routes = resolve(APP, "src/app");
    const withQuiz = readdirSync(routes, { withFileTypes: true }).filter(
      (d) => d.isDirectory() && readdirSync(resolve(routes, d.name)).includes("quiz.tsx"),
    );
    expect(withQuiz).toHaveLength(LEARN_QUIZ_SECTION_COUNT);
  });

  it("the same widget kinds on iPhone and Android", () => {
    const android = readFileSync(resolve(APP, "src/lib/appSurfaces/widgets/registry.ts"), "utf8");
    const androidNames = [...android.matchAll(/\{ name: "(\w+)Widget", render:/g)].map((m) => m[1]);
    const ios = readFileSync(resolve(APP, "targets/munib-tracker-widgets/index.swift"), "utf8");
    const iosNames = [...ios.matchAll(/^\s+(\w+)Widget\(\)$/gm)].map((m) => m[1]);
    expect(androidNames).toHaveLength(WIDGET_KIND_COUNT);
    expect([...iosNames].sort()).toEqual([...androidNames].sort());
  });

  it("Apple Watch complications", () => {
    const swift = readFileSync(
      resolve(APP, "targets/munib-tracker-watch-widgets/index.swift"),
      "utf8",
    );
    expect(swift.match(/^\s+Watch\w+Complication\(\)$/gm)).toHaveLength(
      APPLE_WATCH_COMPLICATION_COUNT,
    );
  });
});

describe("feature inventory", () => {
  const items = MUNIB_FEATURE_INVENTORY.flatMap((g) => g.items);

  it("SHIPPED_FEATURE_COUNT counts every shipped item", () => {
    expect(SHIPPED_FEATURE_COUNT).toBe(items.filter((i) => i.status === "shipped").length);
  });

  it.each(LOCALES)("%s inventory has the same items per group as English", (locale) => {
    const localized = getFeatureInventory(locale);
    expect(localized.map((g) => [g.id, g.items.length])).toEqual(
      MUNIB_FEATURE_INVENTORY.map((g) => [g.id, g.items.length]),
    );
  });

  it("lists the features shipped since the last content pass", () => {
    const names = items.map((i) => i.name);
    for (const name of [
      "Circle management",
      "Item-by-item sync",
      "A fresh start for each account",
      "Quizzes and flash cards",
      "Salah times in polar regions",
    ]) {
      expect(names).toContain(name);
    }
    const backup = items.find((i) => i.name === "Backup and restore");
    expect(backup?.detail).toMatch(/passphrase/);
    const appLock = items.find((i) => i.name === "App lock");
    expect(appLock?.detail).toMatch(/what changes/);
  });
});
