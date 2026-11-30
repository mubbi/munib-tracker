import { hadithEditionSlug, hasHadithTranslationEdition } from "@munib-tracker/shared/i18n";
import type {
  HadithCollection,
  HadithCollectionData,
  HadithItem,
  HadithSection,
} from "@munib-tracker/shared/types";

import { HadithRepository } from "@/db";
import { shouldCacheHadith } from "@/lib/cache-prefs";
import { reportOssContentDownloadFailure } from "@/lib/report-oss-content-download-failure";
import { fetchStaticJson } from "@/lib/static-json-fetch";
import { preferencesStore } from "@/stores/preferences-store";

/**
 * D6 — full hadith collections fetched on demand from fawazahmed0/hadith-api
 * (no key). Cache-first over AsyncStorage. Each collection is grouped into its
 * "books" (sections) so users browse a limited set at a time rather than the
 * whole corpus at once. Empty numbering placeholders are dropped.
 *
 * Translations: `eng-*` + `ara-*` always; an extra edition is fetched when the
 * user's `translationLocale` maps to a fawazahmed0 prefix (ur, id, tr, bn, fr,
 * ru). Other locales fall back to English at display time.
 */

/** `@1` = the maintained v1 branch (no tags upstream); see {@link isRemoteHadithEdition}. */
const HADITH_CDN = "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions";
const SOURCE_PROVIDER = "fawazahmed0/hadith-api";

interface RemoteCollectionDef {
  id: string; // fawazahmed0 book slug
  nameEnglish: string;
  nameArabic: string;
}

const REMOTE_DEFS: RemoteCollectionDef[] = [
  { id: "bukhari", nameEnglish: "Sahih al-Bukhari", nameArabic: "صحيح البخاري" },
  { id: "muslim", nameEnglish: "Sahih Muslim", nameArabic: "صحيح مسلم" },
  { id: "abudawud", nameEnglish: "Sunan Abu Dawud", nameArabic: "سنن أبي داود" },
  { id: "tirmidhi", nameEnglish: "Jami' at-Tirmidhi", nameArabic: "جامع الترمذي" },
  { id: "nasai", nameEnglish: "Sunan an-Nasa'i", nameArabic: "سنن النسائي" },
  { id: "ibnmajah", nameEnglish: "Sunan Ibn Majah", nameArabic: "سنن ابن ماجه" },
];

export const REMOTE_COLLECTIONS: HadithCollection[] = REMOTE_DEFS.map((d) => ({
  id: d.id,
  nameEnglish: d.nameEnglish,
  nameArabic: d.nameArabic,
  bundled: false,
}));

export function isRemoteCollection(id: string): boolean {
  return REMOTE_DEFS.some((d) => d.id === id);
}

export function getRemoteCollection(id: string): HadithCollection | undefined {
  return REMOTE_COLLECTIONS.find((c) => c.id === id);
}

interface RemoteHadith {
  hadithnumber: number;
  text: string;
  grades?: Array<{ name: string; grade: string }>;
}

interface SectionDetail {
  hadithnumber_first: number;
  hadithnumber_last: number;
}

interface RemoteEdition {
  metadata?: {
    sections?: Record<string, string>;
    section_details?: Record<string, SectionDetail>;
  };
  hadiths: RemoteHadith[];
}

async function fetchEdition(
  name: string,
  context: {
    collectionId: string;
    translationLocale: string;
    editionSlugs: string[];
  },
): Promise<RemoteEdition> {
  const url = `${HADITH_CDN}/${name}.min.json`;
  return fetchStaticJson<RemoteEdition>(
    url,
    {
      contentKind: "hadith_collection",
      contentKey: `hadith_collection:${context.collectionId}:${context.translationLocale}:${name}`,
      sourceProvider: SOURCE_PROVIDER,
      contentMeta: {
        collectionId: context.collectionId,
        contentId: context.collectionId,
        sourceSlug: name,
        translationLocale: context.translationLocale,
        editionSlugs: context.editionSlugs,
        decisionId: "D6",
      },
    },
    // A whole collection is several MB (Bengali Bukhari ~15 MB): a longer
    // per-attempt budget than a single surah, same default size cap.
    { validate: isRemoteHadithEdition, timeoutMs: HADITH_EDITION_TIMEOUT_MS },
  );
}

const HADITH_EDITION_TIMEOUT_MS = 120_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Structural check for a fawazahmed0 hadith edition before it is cached
 * (`fetchStaticJson` `validate`): `hadiths` must be `{ hadithnumber: number,
 * text?: string }` rows and `metadata`, when present, an object. The CDN ref
 * stays on the maintained `@1` branch (no tags upstream), so this and the size
 * cap are what keep a malformed file out of the offline cache.
 */
export function isRemoteHadithEdition(data: unknown): boolean {
  if (!isRecord(data) || !Array.isArray(data.hadiths)) return false;
  if (data.metadata !== undefined && !isRecord(data.metadata)) return false;
  return data.hadiths.every(
    (row) =>
      isRecord(row) &&
      typeof row.hadithnumber === "number" &&
      Number.isFinite(row.hadithnumber) &&
      (row.text === undefined || row.text === null || typeof row.text === "string") &&
      (row.grades === undefined || Array.isArray(row.grades)),
  );
}

function cacheKeyFor(collectionId: string, translationLocale: string): string {
  return `${collectionId}:${translationLocale}`;
}

/**
 * Cache-first fetch of a full collection, grouped into sections. On a cache miss
 * English + Arabic editions are always fetched; a locale translation edition is
 * added when available for the user's `translationLocale`.
 */
export async function fetchRemoteCollection(id: string): Promise<HadithCollectionData> {
  const translationLocale = preferencesStore.getState().prefs.translationLocale;
  const cacheKey = cacheKeyFor(id, translationLocale);
  const cached = (await HadithRepository.getCachedBook(cacheKey)) as HadithCollectionData | null;
  if (cached?.items) return cached;

  const def = REMOTE_DEFS.find((d) => d.id === id);
  if (!def) {
    const error = new Error(`Unknown collection: ${id}`);
    reportOssContentDownloadFailure({
      contentKind: "hadith_collection",
      contentKey: `hadith_collection:${id}:${translationLocale}`,
      sourceProvider: SOURCE_PROVIDER,
      sourceUrl: HADITH_CDN,
      contentMeta: {
        collectionId: id,
        contentId: id,
        translationLocale,
        decisionId: "D6",
      },
      errorCode: "unknown_content",
      errorMessage: error.message,
      error,
    });
    throw error;
  }

  const localeEdition = hasHadithTranslationEdition(translationLocale)
    ? hadithEditionSlug(translationLocale, id)
    : null;

  const editionSlugs = [`eng-${id}`, `ara-${id}`, ...(localeEdition ? [localeEdition] : [])];
  const editionContext = { collectionId: id, translationLocale, editionSlugs };

  const [english, arabic, localized] = await Promise.all([
    fetchEdition(`eng-${id}`, editionContext),
    fetchEdition(`ara-${id}`, editionContext),
    localeEdition ? fetchEdition(localeEdition, editionContext) : null,
  ]);
  const arabicByNumber = new Map(arabic.hadiths.map((h) => [h.hadithnumber, h.text]));
  const localizedByNumber = localized
    ? new Map(localized.hadiths.map((h) => [h.hadithnumber, h.text]))
    : null;

  // Section lookup by hadith number range.
  const sectionNames = english.metadata?.sections ?? {};
  const sectionDetails = english.metadata?.section_details ?? {};
  const sectionRanges = Object.entries(sectionDetails)
    .map(([sid, d]) => ({ id: sid, name: sectionNames[sid] ?? "", ...d }))
    .filter((s) => s.name)
    .sort((a, b) => a.hadithnumber_first - b.hadithnumber_first);
  const sectionFor = (num: number) =>
    sectionRanges.find((s) => num >= s.hadithnumber_first && num <= s.hadithnumber_last);

  const items: HadithItem[] = [];
  for (const h of english.hadiths) {
    const text = (h.text ?? "").trim();
    if (!text) continue; // drop empty numbering placeholders
    const section = sectionFor(h.hadithnumber);
    const grade = h.grades?.find((g) => g.grade);
    const localizedText = localizedByNumber?.get(h.hadithnumber)?.trim();
    const item: HadithItem = {
      id: `${id}:${h.hadithnumber}`,
      collection: id,
      number: String(h.hadithnumber),
      arabic: (arabicByNumber.get(h.hadithnumber) ?? "").trim(),
      english: text,
      reference: `${def.nameEnglish} ${h.hadithnumber}`,
    };
    if (localizedText) {
      item.translations = { [translationLocale]: localizedText };
    }
    if (section) {
      item.book = section.name;
      item.chapterId = section.id;
    }
    if (grade?.grade) {
      item.grade = grade.grade;
      item.gradedBy = grade.name;
    }
    items.push(item);
  }

  if (items.length === 0) {
    const error = new Error(`Empty hadith collection payload for ${id}`);
    reportOssContentDownloadFailure({
      contentKind: "hadith_collection",
      contentKey: `hadith_collection:${id}:${translationLocale}`,
      sourceProvider: SOURCE_PROVIDER,
      sourceUrl: `${HADITH_CDN}/eng-${id}.min.json`,
      contentMeta: {
        collectionId: id,
        contentId: id,
        displayName: def.nameEnglish,
        translationLocale,
        editionSlugs,
        decisionId: "D6",
      },
      errorCode: "empty_payload",
      errorMessage: error.message,
      error,
    });
    throw error;
  }

  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.chapterId ?? "", (counts.get(it.chapterId ?? "") ?? 0) + 1);
  const sections: HadithSection[] = sectionRanges
    .map((s) => ({ id: s.id, name: s.name, count: counts.get(s.id) ?? 0 }))
    .filter((s) => s.count > 0);

  // Persist to disk only when the user allows saving hadith locally; otherwise
  // it stays in the session cache and refetches next launch.
  const persist = shouldCacheHadith();
  const data: HadithCollectionData = { sections, items };
  await HadithRepository.setCachedBook(cacheKey, data, persist);
  return data;
}
