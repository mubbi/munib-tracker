import { hadithEditionSlug, hasHadithTranslationEdition } from "@munib-tracker/shared/i18n";
import type {
  AppLocale,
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
 *
 * A whole edition is 5–15 MB, so a screen that only cites a hadith (excerpt
 * cards) fetches that one hadith ({@link fetchRemoteHadith}, ~1 KB per edition)
 * and full collections download only for the reader, one edition at a time.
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
    /** Full edition: every section. */
    sections?: Record<string, string>;
    section_details?: Record<string, SectionDetail>;
    /** Single-hadith file: the one section it belongs to. */
    section?: Record<string, string>;
    section_detail?: Record<string, SectionDetail>;
  };
  hadiths: RemoteHadith[];
}

interface EditionContext {
  collectionId: string;
  translationLocale: string;
  editionSlugs: string[];
}

/** `path` is `<edition>` for a whole collection or `<edition>/<number>` for one hadith. */
function editionRequest(path: string, sourceSlug: string, context: EditionContext) {
  return {
    url: `${HADITH_CDN}/${path}.min.json`,
    context: {
      contentKind: "hadith_collection" as const,
      contentKey: `hadith_collection:${context.collectionId}:${context.translationLocale}:${path}`,
      sourceProvider: SOURCE_PROVIDER,
      contentMeta: {
        collectionId: context.collectionId,
        contentId: context.collectionId,
        sourceSlug,
        translationLocale: context.translationLocale,
        editionSlugs: context.editionSlugs,
        decisionId: "D6",
      },
    },
  };
}

/**
 * Full-edition downloads run one at a time. Each body is decoded into a native
 * string several MB long before it reaches JS; decoding a screen's worth in
 * parallel exhausted the Java heap on 256 MB devices (OutOfMemoryError in
 * `StringFactory.newStringFromUtf8Bytes`). Total transfer time is unchanged.
 */
let editionQueue: Promise<unknown> = Promise.resolve();

function runSerially<T>(task: () => Promise<T>): Promise<T> {
  const run = editionQueue.then(task);
  editionQueue = run.catch(() => {});
  return run;
}

function fetchEdition(name: string, context: EditionContext): Promise<RemoteEdition> {
  const { url, context: reportContext } = editionRequest(name, name, context);
  return runSerially(() =>
    fetchStaticJson<RemoteEdition>(url, reportContext, {
      validate: isRemoteHadithEdition,
      // A whole collection is several MB (Bengali Bukhari ~15 MB): a longer
      // per-attempt budget than a single surah, same default size cap.
      timeoutMs: HADITH_EDITION_TIMEOUT_MS,
      // The processed collection is cached by HadithRepository; holding the
      // raw editions too would keep every corpus in RAM twice.
      memoryCache: false,
    }),
  );
}

/** One hadith from one edition (~1 KB): what an excerpt card needs. */
function fetchEditionHadith(
  name: string,
  hadithNumber: string,
  context: EditionContext,
): Promise<RemoteEdition> {
  const { url, context: reportContext } = editionRequest(`${name}/${hadithNumber}`, name, context);
  return fetchStaticJson<RemoteEdition>(url, reportContext, { validate: isRemoteHadithEdition });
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

interface SectionRange extends SectionDetail {
  id: string;
  name: string;
}

/** Named sections ordered by first hadith number (unnamed ones are dropped). */
function sectionRangesOf(
  names: Record<string, string> = {},
  details: Record<string, SectionDetail> = {},
): SectionRange[] {
  return Object.entries(details)
    .map(([sid, d]) => ({ id: sid, name: names[sid] ?? "", ...d }))
    .filter((s) => s.name)
    .sort((a, b) => a.hadithnumber_first - b.hadithnumber_first);
}

function sectionFor(ranges: SectionRange[], num: number): SectionRange | undefined {
  return ranges.find((s) => num >= s.hadithnumber_first && num <= s.hadithnumber_last);
}

function textByNumber(edition: RemoteEdition | null): Map<number, string> | null {
  return edition ? new Map(edition.hadiths.map((h) => [h.hadithnumber, h.text])) : null;
}

/** The editions to merge for a collection in the reader's translation locale. */
function editionsFor(collectionId: string, translationLocale: AppLocale) {
  const localeEdition = hasHadithTranslationEdition(translationLocale)
    ? hadithEditionSlug(translationLocale, collectionId)
    : null;
  const editionSlugs = [
    `eng-${collectionId}`,
    `ara-${collectionId}`,
    ...(localeEdition ? [localeEdition] : []),
  ];
  const context: EditionContext = { collectionId, translationLocale, editionSlugs };
  return { localeEdition, context };
}

/**
 * Merge one English row with its Arabic / locale text into a {@link HadithItem}.
 * `null` for an empty numbering placeholder.
 */
function toHadithItem(
  def: RemoteCollectionDef,
  h: RemoteHadith,
  merge: {
    arabic: Map<number, string> | null;
    localized: Map<number, string> | null;
    translationLocale: string;
    sections: SectionRange[];
  },
): HadithItem | null {
  const text = (h.text ?? "").trim();
  if (!text) return null;
  const section = sectionFor(merge.sections, h.hadithnumber);
  const grade = h.grades?.find((g) => g.grade);
  const localizedText = merge.localized?.get(h.hadithnumber)?.trim();
  const item: HadithItem = {
    id: `${def.id}:${h.hadithnumber}`,
    collection: def.id,
    number: String(h.hadithnumber),
    arabic: (merge.arabic?.get(h.hadithnumber) ?? "").trim(),
    english: text,
    reference: `${def.nameEnglish} ${h.hadithnumber}`,
  };
  if (localizedText) {
    item.translations = { [merge.translationLocale]: localizedText };
  }
  if (section) {
    item.book = section.name;
    item.chapterId = section.id;
  }
  if (grade?.grade) {
    item.grade = grade.grade;
    item.gradedBy = grade.name;
  }
  return item;
}

/** Collection builds in progress, by cache key: concurrent callers share one. */
const collectionsInFlight = new Map<string, Promise<HadithCollectionData>>();

/**
 * Cache-first fetch of a full collection, grouped into sections. On a cache miss
 * English + Arabic editions are always fetched; a locale translation edition is
 * added when available for the user's `translationLocale`. Concurrent calls for
 * the same collection share one download.
 */
export function fetchRemoteCollection(id: string): Promise<HadithCollectionData> {
  const translationLocale = preferencesStore.getState().prefs.translationLocale;
  const cacheKey = cacheKeyFor(id, translationLocale);
  const pending = collectionsInFlight.get(cacheKey);
  if (pending) return pending;
  const build = loadRemoteCollection(id, translationLocale, cacheKey).finally(() => {
    collectionsInFlight.delete(cacheKey);
  });
  collectionsInFlight.set(cacheKey, build);
  return build;
}

async function loadRemoteCollection(
  id: string,
  translationLocale: AppLocale,
  cacheKey: string,
): Promise<HadithCollectionData> {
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

  const { localeEdition, context: editionContext } = editionsFor(id, translationLocale);
  const { editionSlugs } = editionContext;

  const [english, arabic, localized] = await Promise.all([
    fetchEdition(`eng-${id}`, editionContext),
    fetchEdition(`ara-${id}`, editionContext),
    localeEdition ? fetchEdition(localeEdition, editionContext) : null,
  ]);

  const sectionRanges = sectionRangesOf(
    english.metadata?.sections,
    english.metadata?.section_details,
  );
  const merge = {
    arabic: textByNumber(arabic),
    localized: textByNumber(localized),
    translationLocale,
    sections: sectionRanges,
  };

  const items: HadithItem[] = [];
  for (const h of english.hadiths) {
    const item = toHadithItem(def, h, merge);
    if (item) items.push(item);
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

/**
 * One hadith of a remote collection, for screens that cite it (excerpt cards,
 * info sheets). Served from the full collection when that is already cached;
 * otherwise only this hadith's English / Arabic / locale files are fetched —
 * never the multi-MB editions. Same item shape as {@link fetchRemoteCollection}.
 * `undefined` for an unknown collection or an empty placeholder number.
 */
export async function fetchRemoteHadith(
  collectionId: string,
  hadithNumber: string,
): Promise<HadithItem | undefined> {
  const def = REMOTE_DEFS.find((d) => d.id === collectionId);
  if (!def) return undefined;
  const translationLocale = preferencesStore.getState().prefs.translationLocale;
  const itemId = `${collectionId}:${hadithNumber}`;

  const cached = await HadithRepository.getCachedBook(cacheKeyFor(collectionId, translationLocale));
  if (cached?.items) return cached.items.find((item) => item.id === itemId);

  const { localeEdition, context } = editionsFor(collectionId, translationLocale);
  const [english, arabic, localized] = await Promise.all([
    fetchEditionHadith(`eng-${collectionId}`, hadithNumber, context),
    fetchEditionHadith(`ara-${collectionId}`, hadithNumber, context),
    localeEdition ? fetchEditionHadith(localeEdition, hadithNumber, context) : null,
  ]);

  const row = english.hadiths.find((h) => String(h.hadithnumber) === hadithNumber);
  if (!row) return undefined;
  return (
    toHadithItem(def, row, {
      arabic: textByNumber(arabic),
      localized: textByNumber(localized),
      translationLocale,
      sections: sectionRangesOf(english.metadata?.section, english.metadata?.section_detail),
    }) ?? undefined
  );
}
