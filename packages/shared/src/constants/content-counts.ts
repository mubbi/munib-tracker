/**
 * Counts of bundled content, for marketing copy and credits (D52).
 *
 * Kept as plain numbers so the marketing site never imports the multi-MB
 * content modules; `content-counts.test.ts` pins each one to the real data.
 */

/** Distinct duas in `DUA_ITEMS` (the full Hisnul Muslim, 16 categories). */
export const DUA_COUNT = 293;

/** Dua categories in `DUA_ITEMS`. */
export const DUA_CATEGORY_COUNT = 16;

/** Adhkar in `ZIKR_ITEMS`. */
export const ADHKAR_COUNT = 60;

/** Adhkar categories in `ZIKR_ITEMS` (morning, evening, after Salah, …). */
export const ADHKAR_CATEGORY_COUNT = 7;

/**
 * Salawat (durood) wordings in `DUROOD_ITEMS` (`kind: "salawat"`); the list
 * also carries hadith on the virtue of sending salawat (`kind: "virtue"`).
 */
export const DUROOD_COUNT = 7;

/** Qur'an translation editions (bundled + on demand) in `quran-edition-defs.json`. */
export const QURAN_TRANSLATION_COUNT = 25;

/** Translations that ship inside the app (the rest download on demand). */
export const QURAN_BUNDLED_TRANSLATION_COUNT = 2;

/** Tafsir editions fetched on demand (`quran-tafsir-defs.json`). */
export const TAFSIR_EDITION_COUNT = 123;

/** App interface languages (`LOCALE_REGISTRY`). */
export const APP_LOCALE_COUNT = 24;

/**
 * Lessons per Learn section, as the app counts them (each section's topic
 * list, as its lesson counter reads it); seerah and history count events.
 */
export const LEARN_SECTION_COUNTS = {
  aqeedah: 24,
  prophets: 32,
  seerah: 30,
  battles: 18,
  jannah: 18,
  jahannam: 27,
  lastDay: 21,
  sahaba: 30,
  history: 15,
  learnDua: 20,
  learnDuaOccasions: 16,
  newMuslim: 18,
  salahGuide: 25,
  taharah: 28,
  friday: 6,
  laylatAlQadr: 8,
  eid: 6,
  ruqyah: 8,
  finance: 14,
  janazah: 20,
  fidyah: 5,
  hajj: 25,
  whiteDays: 5,
  learnQuran: 18,
} as const;

/**
 * Every cited lesson in the Learn library: the topic lists of all Learn
 * sections (occasions and the three short later-battle notes excluded).
 */
export const LEARN_LESSON_COUNT = 421;

/**
 * The rounded figure marketing copy uses ("400+"): `LEARN_LESSON_COUNT`
 * rounded down to the nearest 50, so the claim stays true as lessons grow.
 */
export const LEARN_LESSON_COUNT_FLOOR = Math.floor(LEARN_LESSON_COUNT / 50) * 50;

/** Prophets with their own profile in the Prophets section ("25 prophets"). */
export const PROPHET_PROFILE_COUNT = 25;

/** Learn sections with a quiz (and a matching flash-card deck) in the app. */
export const LEARN_QUIZ_SECTION_COUNT = 27;

/** Home-screen widget kinds, the same set on iPhone and Android. */
export const WIDGET_KIND_COUNT = 14;

/** Apple Watch face complications. */
export const APPLE_WATCH_COMPLICATION_COUNT = 8;
