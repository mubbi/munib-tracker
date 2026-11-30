import type { QuranEdition } from "@munib-tracker/shared/types";

import { REMOTE_EDITIONS } from "@/api/quran-remote";
import { getEditionById } from "@/lib/quran";
import { ALL_QURAN_TRANSLATIONS } from "@/lib/quran-translation-options";

/**
 * Which translation edition a Qur'an reader shows, shared by the surah reader
 * (`useSurahEditions`) and the page reader (`app/quran/page/[page].tsx`) so the
 * two never disagree. Editions resolve against every translation — bundled AND
 * remote (`ALL_QURAN_TRANSLATIONS`) — never the bundled list alone.
 */

/** Bundled stand-in while a remote edition is loading or offline. */
export const BUNDLED_TRANSLATION_FALLBACK_ID = "en-pickthall";

/**
 * The edition record for a translation id (its name, language, direction):
 * the edition itself, else the bundled English stand-in, else the first
 * edition. Undefined only when the translation registry is empty.
 */
export function resolveTranslationEdition(id: string): QuranEdition | undefined {
  return (
    ALL_QURAN_TRANSLATIONS.find((e) => e.id === id) ??
    ALL_QURAN_TRANSLATIONS.find((e) => e.id === BUNDLED_TRANSLATION_FALLBACK_ID) ??
    ALL_QURAN_TRANSLATIONS[0]
  );
}

/**
 * Text direction of a translation edition: the bundled metadata, else the
 * remote registry (both declare it per the edition's language — RTL for the
 * `RTL_LOCALES` languages); `ltr` when the edition is unknown.
 */
export function translationEditionDirection(id: string): "ltr" | "rtl" {
  return (
    getEditionById(id)?.direction ?? REMOTE_EDITIONS.find((e) => e.id === id)?.direction ?? "ltr"
  );
}
