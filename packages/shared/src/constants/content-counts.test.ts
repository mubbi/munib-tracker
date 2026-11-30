import { describe, expect, it } from "vitest";
import { AQEDAH_TOPICS } from "../content/aqeedah";
import { BATTLES_TOPICS } from "../content/battles";
import { DUA_ITEMS } from "../content/duas";
import { DUROOD_ITEMS } from "../content/duroods";
import { EID_GUIDE_TOPICS } from "../content/eid-guide";
import { FIDYAH_GUIDE_TOPICS } from "../content/fidyah-guide";
import { FRIDAY_GUIDE_TOPICS } from "../content/friday-guide";
import { HAJJ_GUIDE_TOPICS } from "../content/hajj-guide";
import { ISLAMIC_FINANCE_TOPICS } from "../content/islamic-finance";
import { ISLAMIC_HISTORY_EVENTS } from "../content/islamic-history";
import { JAHANNAM_TOPICS } from "../content/jahannam";
import { JANAZAH_GUIDE_TOPICS } from "../content/janazah-guide";
import { JANNAH_TOPICS } from "../content/jannah";
import { LAST_DAY_TOPICS } from "../content/last-day";
import { LAYLAT_AL_QADR_TOPICS } from "../content/laylat-al-qadr";
import { LEARN_DUA_TOPICS } from "../content/learn-dua";
import { LEARN_DUA_OCCASIONS } from "../content/learn-dua-occasions";
import { NEW_MUSLIM_TOPICS } from "../content/new-muslim";
import { PROPHETS_TOPICS } from "../content/prophets";
import { PROPHETS_BIO_TOPICS } from "../content/prophets-bios";
import { QURAN_GUIDE_TOPICS } from "../content/quran-guide";
import { RUQYAH_TOPICS } from "../content/ruqyah";
import { SAHABA_PROFILES } from "../content/sahaba";
import { SALAH_GUIDE_TOPICS } from "../content/salah-guide";
import { SEERAH_EVENTS } from "../content/seerah";
import { TAHARAH_TOPICS } from "../content/taharah";
import { WHITE_DAYS_GUIDE_TOPICS } from "../content/white-days-guide";
import { ZIKR_ITEMS } from "../content/zikr";
import { LOCALE_REGISTRY } from "../i18n/locale-registry";
import editionDefs from "../i18n/quran-edition-defs.json";
import tafsirDefs from "../i18n/quran-tafsir-defs.json";
import {
  ADHKAR_CATEGORY_COUNT,
  ADHKAR_COUNT,
  APP_LOCALE_COUNT,
  DUA_CATEGORY_COUNT,
  DUA_COUNT,
  DUROOD_COUNT,
  LEARN_LESSON_COUNT,
  LEARN_LESSON_COUNT_FLOOR,
  LEARN_SECTION_COUNTS,
  PROPHET_PROFILE_COUNT,
  QURAN_BUNDLED_TRANSLATION_COUNT,
  QURAN_TRANSLATION_COUNT,
  TAFSIR_EDITION_COUNT,
} from "./content-counts";

describe("content counts", () => {
  it("DUA_COUNT matches the bundled duas", () => {
    expect(DUA_COUNT).toBe(DUA_ITEMS.length);
    expect(new Set(DUA_ITEMS.map((dua) => dua.id)).size).toBe(DUA_COUNT);
    expect(new Set(DUA_ITEMS.map((dua) => dua.categoryId)).size).toBe(DUA_CATEGORY_COUNT);
  });

  it("adhkar and durood counts match the bundled lists", () => {
    expect(ZIKR_ITEMS).toHaveLength(ADHKAR_COUNT);
    expect(new Set(ZIKR_ITEMS.map((z) => z.categoryId)).size).toBe(ADHKAR_CATEGORY_COUNT);
    expect(DUROOD_ITEMS.filter((d) => d.kind === "salawat")).toHaveLength(DUROOD_COUNT);
  });

  it("Qur'an edition counts match the edition registries", () => {
    const translations = editionDefs.filter((e) => e.kind === "translation");
    expect(translations).toHaveLength(QURAN_TRANSLATION_COUNT);
    expect(translations.filter((e) => e.bundled)).toHaveLength(QURAN_BUNDLED_TRANSLATION_COUNT);
    expect(new Set(tafsirDefs.map((t) => t.id)).size).toBe(TAFSIR_EDITION_COUNT);
  });

  it("APP_LOCALE_COUNT matches the locale registry", () => {
    expect(LOCALE_REGISTRY).toHaveLength(APP_LOCALE_COUNT);
  });

  it("Learn section counts match each section's topic list", () => {
    const actual: Record<keyof typeof LEARN_SECTION_COUNTS, number> = {
      aqeedah: AQEDAH_TOPICS.length,
      prophets: PROPHETS_TOPICS.length,
      seerah: SEERAH_EVENTS.length,
      battles: BATTLES_TOPICS.length,
      jannah: JANNAH_TOPICS.length,
      jahannam: JAHANNAM_TOPICS.length,
      lastDay: LAST_DAY_TOPICS.length,
      sahaba: SAHABA_PROFILES.length,
      history: ISLAMIC_HISTORY_EVENTS.length,
      learnDua: LEARN_DUA_TOPICS.length,
      learnDuaOccasions: LEARN_DUA_OCCASIONS.length,
      newMuslim: NEW_MUSLIM_TOPICS.length,
      salahGuide: SALAH_GUIDE_TOPICS.length,
      taharah: TAHARAH_TOPICS.length,
      friday: FRIDAY_GUIDE_TOPICS.length,
      laylatAlQadr: LAYLAT_AL_QADR_TOPICS.length,
      eid: EID_GUIDE_TOPICS.length,
      ruqyah: RUQYAH_TOPICS.length,
      finance: ISLAMIC_FINANCE_TOPICS.length,
      janazah: JANAZAH_GUIDE_TOPICS.length,
      fidyah: FIDYAH_GUIDE_TOPICS.length,
      hajj: HAJJ_GUIDE_TOPICS.length,
      whiteDays: WHITE_DAYS_GUIDE_TOPICS.length,
      learnQuran: QURAN_GUIDE_TOPICS.filter((t) => !t.comingSoon).length,
    };
    expect(actual).toEqual(LEARN_SECTION_COUNTS);
    expect(PROPHETS_BIO_TOPICS).toHaveLength(PROPHET_PROFILE_COUNT);
  });

  it("LEARN_LESSON_COUNT is the sum of the Learn sections and its floor is a true claim", () => {
    const { learnDuaOccasions: _occasions, ...lessons } = LEARN_SECTION_COUNTS;
    const total = Object.values(lessons).reduce((sum, n) => sum + n, 0);
    expect(LEARN_LESSON_COUNT).toBe(total);
    expect(LEARN_LESSON_COUNT_FLOOR).toBeLessThanOrEqual(LEARN_LESSON_COUNT);
    expect(LEARN_LESSON_COUNT_FLOOR % 50).toBe(0);
  });
});
