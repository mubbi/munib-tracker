import type {
  DuaItem,
  DurudItem,
  HadithItem,
  NameOfAllah,
  RevelationPlace,
  Surah,
  UserPreferences,
  ZikrItem,
} from "@munib-tracker/shared/types";
import Fuse from "fuse.js";

import {
  DUA_CORPUS,
  DUROOD_CORPUS,
  loadZikrItems as loadZikrCorpus,
  NAMES_CORPUS,
} from "@/lib/content-loaders";
import { ensureBundledCollection, getBundledCollection, getBundledCollections } from "@/lib/hadith";
import type { ImlaeiText } from "@/lib/indopak/imlaei";
import { ensureImlaeiSearchText } from "@/lib/quran-imlaei-search";
import { getSurahMeta } from "@/lib/quran-meta";
import {
  createFuzzyIndex,
  type FuseDoc,
  type FuzzyField,
  type FuzzyIndex,
  fuseOptions,
  fusePattern,
  fuseSearch,
  MIN_TOKEN_LENGTH,
  makeFuse,
  toFuseDocs,
  tokenize,
} from "@/lib/search-fuse";
import {
  SEARCH_CATEGORY_ORDER,
  type SearchCategory,
  type SearchGroup,
  type SearchResult,
} from "@/lib/search-types";
import { resolveHadithTranslation, resolveTranslationField } from "@/lib/translation-locale";
import { zikrQuranDestination } from "@/lib/zikr-quran";
import type { CustomAdhkar } from "@/stores/custom-adhkar-store";
import type { CustomTasbeeh } from "@/stores/custom-tasbeeh-store";
import { preferencesStore } from "@/stores/preferences-store";

export type { FuzzyField, FuzzyIndex } from "@/lib/search-fuse";
export { createFuzzyIndex, normalize, tokenize } from "@/lib/search-fuse";
export type { SearchCategory, SearchGroup, SearchHref, SearchResult } from "@/lib/search-types";
export { SEARCH_CATEGORY_ORDER } from "@/lib/search-types";

/**
 * Universal, offline search across every bundled content source (Qur'an, hadith,
 * duas, adhkar, duroods, and the 99 names). Pure and framework-free so it can be
 * unit-tested and driven from a single screen.
 *
 * Design notes:
 * - Matching is diacritic-insensitive on both sides (Arabic harakat and Latin
 *   accents are stripped, and transliteration joiners like `'`/`-` are removed)
 *   so "subhanallah" finds "Subhan-Allah" and a bare Arabic query finds a
 *   fully-vocalised ayah.
 * - Ranking + typo tolerance come from Fuse.js run over the *normalized* fields,
 *   with weighted keys (title/name outrank body text) and token-AND matching via
 *   extended search, so "forgivness" still finds "forgiveness".
 * - The small in-memory corpora (duas/adhkar/names/duroods/bundled hadith) plus
 *   the 114 surah names are indexed instantly. Qur'an ayah full-text is far
 *   larger, so its Fuse index is built lazily and cached — the caller runs
 *   {@link searchQuranAyahs} off the interaction thread to keep typing smooth.
 * - Learn guide corpora live in {@link ./search-guides} and load on first guide hit.
 */

function scriptureSubtitle<T extends { translation: string; translations?: unknown }>(
  item: T,
): string {
  return resolveTranslationField(item, preferencesStore.getState().prefs);
}

/** Translation edition used for Qur'an ayah full-text (matches /quran/search). */
const QURAN_SEARCH_EDITION = "en-pickthall";

const DEFAULT_GROUP_LIMIT = 6;
const DEFAULT_AYAH_LIMIT = 8;

/** "sahih" -> "Sahih"; used for the hadith grade badge. */
function capitalize(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// ── Per-source indexes (lazy + cached) ───────────────────────────────────────

let duaFuse: Fuse<FuseDoc<DuaItem>> | null = null;
let zikrFuse: Fuse<FuseDoc<ZikrItem>> | null = null;
let duroodFuse: Fuse<FuseDoc<DurudItem>> | null = null;
let nameFuse: Fuse<FuseDoc<NameOfAllah>> | null = null;
let surahFuse: Fuse<FuseDoc<Surah>> | null = null;
let hadithFuse: Fuse<FuseDoc<HadithItem>> | null = null;
let hadithFuseLocale: UserPreferences["translationLocale"] | null = null;
let namePosition: Map<string, number> | null = null;

let duaItemsCache: DuaItem[] | undefined;
let zikrItemsCache: ZikrItem[] | undefined;
let duroodItemsCache: DurudItem[] | undefined;
let namesCache: NameOfAllah[] | undefined;

/** Jest-only: inject corpora without production modules `require()`-ing content. */
export function __setSearchCorporaForTests(corpora: {
  duas?: DuaItem[];
  zikr?: ZikrItem[];
  duroods?: DurudItem[];
  names?: NameOfAllah[];
}): void {
  if (corpora.duas) {
    duaItemsCache = corpora.duas;
    duaFuse = null;
  }
  if (corpora.zikr) {
    zikrItemsCache = corpora.zikr;
    zikrFuse = null;
  }
  if (corpora.duroods) {
    duroodItemsCache = corpora.duroods;
    duroodFuse = null;
  }
  if (corpora.names) {
    namesCache = corpora.names;
    nameFuse = null;
    namePosition = null;
  }
}

type GuideGroupsFn = (
  query: string,
  perGroupLimit: number,
) => Record<"learn", { results: SearchResult[]; total: number }>;

let searchGuideGroupsForTests: GuideGroupsFn | undefined;
let quranModuleForTests: typeof import("@/lib/quran") | undefined;
let imlaeiTextForTests: ImlaeiText | undefined;

/** Jest-only: avoid `await import("./search-guides")` (needs experimental-vm-modules). */
export function __setSearchGuideGroupsForTests(fn: GuideGroupsFn): void {
  searchGuideGroupsForTests = fn;
}

/** Jest-only: inject `@/lib/quran` for ayah index / knowledge card without `require` in prod. */
export function __setQuranModuleForTests(mod: typeof import("@/lib/quran")): void {
  quranModuleForTests = mod;
}

/** Jest-only: inject the Imla'i search text (the bundled file loads with `import()`). */
export function __setImlaeiSearchTextForTests(text: ImlaeiText | undefined): void {
  imlaeiTextForTests = text;
}

async function ensureDuaItems(): Promise<DuaItem[]> {
  if (duaItemsCache) return duaItemsCache;
  duaItemsCache = await DUA_CORPUS.load();
  duaFuse = null;
  return duaItemsCache;
}

async function ensureZikrItems(): Promise<ZikrItem[]> {
  if (zikrItemsCache) return zikrItemsCache;
  zikrItemsCache = await loadZikrCorpus();
  zikrFuse = null;
  return zikrItemsCache;
}

async function ensureDuroodItems(): Promise<DurudItem[]> {
  if (duroodItemsCache) return duroodItemsCache;
  duroodItemsCache = await DUROOD_CORPUS.load();
  duroodFuse = null;
  return duroodItemsCache;
}

async function ensureNames(): Promise<NameOfAllah[]> {
  if (namesCache) return namesCache;
  namesCache = await NAMES_CORPUS.load();
  nameFuse = null;
  namePosition = null;
  return namesCache;
}

/** Warm dua/zikr/names/duroods + Nawawi hadith chunks before the user types (search screens). */
export async function preloadSearchCorpora(): Promise<void> {
  await Promise.all([
    ensureDuaItems(),
    ensureZikrItems(),
    ensureDuroodItems(),
    ensureNames(),
    ensureBundledCollection("nawawi40"),
  ]);
  // Rebuild hadith fuse once Nawawi is available.
  hadithFuse = null;
}

/**
 * Sync getters kick off a corpus load and return `[]` meanwhile. On web the
 * corpus is an async chunk, so an offline fetch can reject — swallow it (the
 * cache stays empty, so the next search retries) rather than leaving an
 * unhandled rejection.
 */
function warmCorpus(load: () => Promise<unknown>): void {
  load().catch(() => {});
}

function loadDuaItems(): DuaItem[] {
  if (duaItemsCache) return duaItemsCache;
  warmCorpus(ensureDuaItems);
  return [];
}

function loadZikrItems(): ZikrItem[] {
  if (zikrItemsCache) return zikrItemsCache;
  warmCorpus(ensureZikrItems);
  return [];
}

function loadDuroodItems(): DurudItem[] {
  if (duroodItemsCache) return duroodItemsCache;
  warmCorpus(ensureDuroodItems);
  return [];
}

function loadNames(): NameOfAllah[] {
  if (namesCache) return namesCache;
  warmCorpus(ensureNames);
  return [];
}
function getNamePosition(): Map<string, number> {
  if (!namePosition) {
    namePosition = new Map(loadNames().map((name, index) => [name.id, index + 1]));
  }
  return namePosition;
}

/** Shared dua field weights, used by the global index and per-category search. */
const DUA_FIELDS: FuzzyField<DuaItem>[] = [
  { key: "title", weight: 5, get: (d) => d.title },
  { key: "translit", weight: 3, get: (d) => d.transliteration },
  { key: "translation", weight: 2, get: (d) => d.translation },
  { key: "arabic", weight: 2, get: (d) => d.arabic },
  { key: "reference", weight: 1, get: (d) => d.reference },
  { key: "chapter", weight: 1, get: (d) => d.chapter },
  { key: "categoryId", weight: 1, get: (d) => d.categoryId },
];

/** Shared zikr field weights, used by the global index and per-category search. */
const ZIKR_FIELDS: FuzzyField<ZikrItem>[] = [
  { key: "title", weight: 5, get: (z) => z.title },
  { key: "translit", weight: 3, get: (z) => z.transliteration },
  { key: "translation", weight: 2, get: (z) => z.translation },
  { key: "arabic", weight: 2, get: (z) => z.arabic },
  { key: "reference", weight: 1, get: (z) => z.reference },
  { key: "categoryId", weight: 1, get: (z) => z.categoryId },
];

function getDuaFuse(): Fuse<FuseDoc<DuaItem>> {
  duaFuse ??= makeFuse(loadDuaItems(), DUA_FIELDS);
  return duaFuse;
}

function getZikrFuse(): Fuse<FuseDoc<ZikrItem>> {
  zikrFuse ??= makeFuse(loadZikrItems(), ZIKR_FIELDS);
  return zikrFuse;
}

/** Shared durood field weights, used by the global index and per-screen search. */
const DUROOD_FIELDS: FuzzyField<DurudItem>[] = [
  { key: "title", weight: 5, get: (d) => d.title },
  { key: "translit", weight: 3, get: (d) => d.transliteration },
  { key: "translation", weight: 2, get: (d) => d.translation },
  { key: "arabic", weight: 2, get: (d) => d.arabic },
];

/** Shared 99-names field weights, used by the global index and per-screen search. */
const NAME_FIELDS: FuzzyField<NameOfAllah>[] = [
  { key: "translit", weight: 5, get: (n) => n.transliteration },
  { key: "translation", weight: 3, get: (n) => n.translation },
  { key: "meaning", weight: 2, get: (n) => n.meaning },
  { key: "arabic", weight: 2, get: (n) => n.arabic },
];

function getDuroodFuse(): Fuse<FuseDoc<DurudItem>> {
  duroodFuse ??= makeFuse(loadDuroodItems(), DUROOD_FIELDS);
  return duroodFuse;
}

function getNameFuse(): Fuse<FuseDoc<NameOfAllah>> {
  nameFuse ??= makeFuse(loadNames(), NAME_FIELDS);
  return nameFuse;
}

/** A fuzzy index over the duroods list, for the in-screen search bar. */
export function createDuroodSearch(items: DurudItem[]): FuzzyIndex<DurudItem> {
  return createFuzzyIndex(items, DUROOD_FIELDS);
}

/** Shared custom-adhkar field weights for the My adhkar screen search bar. */
const CUSTOM_ADHKAR_FIELDS: FuzzyField<CustomAdhkar>[] = [
  { key: "title", weight: 5, get: (a) => a.title },
  { key: "translit", weight: 3, get: (a) => a.transliteration },
  { key: "translation", weight: 2, get: (a) => a.translation },
  { key: "arabic", weight: 2, get: (a) => a.arabic },
  { key: "reference", weight: 1, get: (a) => a.reference },
];

/** A fuzzy index over the user's custom adhkar list. */
export function createCustomAdhkarSearch(items: CustomAdhkar[]): FuzzyIndex<CustomAdhkar> {
  return createFuzzyIndex(items, CUSTOM_ADHKAR_FIELDS);
}

/** A fuzzy index over the user's custom tasbeeh counters (hands-free zikr picker). */
export function createCustomTasbeehSearch(items: CustomTasbeeh[]): FuzzyIndex<CustomTasbeeh> {
  return createFuzzyIndex(items, [
    { key: "title", weight: 5, get: (c) => c.title },
    { key: "description", weight: 1, get: (c) => c.description },
  ]);
}

/** A fuzzy index over the 99 names, for the in-screen search bar. */
export function createNameSearch(items: NameOfAllah[]): FuzzyIndex<NameOfAllah> {
  return createFuzzyIndex(items, NAME_FIELDS);
}

function surahRevelationLabel(place: RevelationPlace): string {
  return place === "makkah" ? "makki makkah meccan" : "madani madinah medinan";
}

function getSurahFuse(): Fuse<FuseDoc<Surah>> {
  surahFuse ??= makeFuse(getSurahMeta(), [
    { key: "translit", weight: 5, get: (s) => s.nameTransliteration },
    { key: "english", weight: 4, get: (s) => s.nameEnglish },
    { key: "number", weight: 5, get: (s) => String(s.number) },
    { key: "arabic", weight: 3, get: (s) => s.nameArabic },
    { key: "revelation", weight: 1, get: (s) => surahRevelationLabel(s.revelationPlace) },
  ]);
  return surahFuse;
}

/** Makki / Madani filter for the Qur'an surah list. */
export type SurahRevelationFilter = "all" | RevelationPlace;

export interface SearchSurahListOptions {
  limit?: number;
  revelation?: SurahRevelationFilter;
}

function applySurahRevelationFilter(
  surahs: Surah[],
  revelation: SurahRevelationFilter = "all",
): Surah[] {
  if (revelation === "all") return surahs;
  return surahs.filter((surah) => surah.revelationPlace === revelation);
}

/** Exact surah number (1–114) when the query is a bare integer. */
function exactSurahNumberMatch(query: string): Surah | null {
  const trimmed = query.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const number = Number(trimmed);
  if (number < 1 || number > 114) return null;
  return getSurahMeta().find((surah) => surah.number === number) ?? null;
}

/**
 * Hadith field weights (universal index and in-collection search). The
 * translation field follows the reader's `translationLocale`, so an index built
 * with these fields belongs to that locale.
 */
function hadithFields(translationLocale: TranslationLocale): FuzzyField<HadithItem>[] {
  return [
    { key: "english", weight: 3, get: (h) => h.english },
    {
      key: "translation",
      weight: 3,
      get: (h) => resolveHadithTranslation(h, { translationLocale }),
    },
    { key: "narrator", weight: 2, get: (h) => h.narrator },
    { key: "reference", weight: 2, get: (h) => h.reference },
    { key: "book", weight: 2, get: (h) => h.book },
    { key: "number", weight: 2, get: (h) => h.number },
    { key: "arabic", weight: 1, get: (h) => h.arabic },
  ];
}

type TranslationLocale = UserPreferences["translationLocale"];

function currentTranslationLocale(): TranslationLocale {
  return preferencesStore.getState().prefs.translationLocale;
}

function getHadithFuse(): Fuse<FuseDoc<HadithItem>> {
  const locale = currentTranslationLocale();
  // Rebuilt when the translation language changes (the translation field is per locale).
  if (!hadithFuse || hadithFuseLocale !== locale) {
    const items: HadithItem[] = [];
    // Universal / light search indexes Nawawi only. Riyad (~2.2 MB) stays lazy —
    // open that collection (or call ensureRiyadHadithSearch) to search it.
    for (const collection of getBundledCollections()) {
      if (collection.id === "riyad_assalihin") continue;
      const bundled = getBundledCollection(collection.id);
      if (bundled) items.push(...bundled.items);
    }
    hadithFuse = makeFuse(items, hadithFields(locale));
    hadithFuseLocale = locale;
  }
  return hadithFuse;
}

/** Fuse doc plus `haystack`: every field, normalized and joined (not a Fuse key). */
type HadithSearchDoc = FuseDoc<HadithItem> & { haystack: string };

/**
 * Shortest query (tokens joined) that may fall through to the typo-tolerant Fuse
 * pass. Shorter input is mid-word typing: a Bitap scan over thousands of long
 * hadith would cost far more than the noise it could match.
 */
const HADITH_FUZZY_MIN_QUERY_LENGTH = 3;

/**
 * In-collection hadith search for bundled highlights and downloaded full books.
 *
 * Full collections (Bukhari ≈ 7.5k) are too large for Fuse Bitap on every
 * keystroke (~300–1000 ms). We pre-normalize a single haystack per item and
 * AND-match query tokens with substring includes (≈5 ms on Bukhari). Typo
 * tolerance falls back to a lazily built Fuse index only when the fast path
 * misses — cheap on Nawawi, rare on large corpora.
 *
 * Memoize per item list (stable once loaded) — never rebuild on each keystroke.
 */
export function createHadithSearch(items: HadithItem[]): FuzzyIndex<HadithItem> {
  const fields = hadithFields(currentTranslationLocale());
  // One pre-normalized haystack per item, in field order, for the fast path.
  const docs: HadithSearchDoc[] = toFuseDocs(items, fields).map((doc) =>
    Object.assign(doc, {
      haystack: fields
        .map((field) => doc[field.key])
        .filter(Boolean)
        .join(" "),
    }),
  );

  let fuse: Fuse<HadithSearchDoc> | null = null;
  const getFuse = (): Fuse<HadithSearchDoc> => {
    fuse ??= new Fuse(docs, fuseOptions(fields));
    return fuse;
  };

  // A bare number ("998") is a hadith-number lookup — deep links such as
  // `/hadith/bukhari?q=998` (marketing site, evidence links) land on it first.
  const exactNumber = (query: string): HadithItem[] => {
    const trimmed = query.trim();
    if (!/^\d+$/.test(trimmed)) return [];
    return items.filter((item) => item.number === trimmed);
  };

  return {
    search(query, limit) {
      const allExact = exactNumber(query);
      const exact = limit ? allExact.slice(0, limit) : allExact;
      const tokens = tokenize(query).filter((token) => token.length >= MIN_TOKEN_LENGTH);
      if (tokens.length === 0) return exact;

      const fast: HadithItem[] = [...exact];
      const exactIds = new Set(exact.map((item) => item.id));
      for (const doc of docs) {
        if (limit && fast.length >= limit) break;
        if (exactIds.has(doc.item.id)) continue;
        if (!tokens.every((token) => doc.haystack.includes(token))) continue;
        fast.push(doc.item);
      }
      if (fast.length > 0) return fast;

      // Typo-tolerant fallback (e.g. "mesenger" → "messenger").
      const pattern = tokens.join(" ");
      if (pattern.length < HADITH_FUZZY_MIN_QUERY_LENGTH) return fast;
      const matches = getFuse().search(pattern, limit ? { limit } : undefined);
      return matches.map((match) => match.item.item);
    },
    count(query) {
      const tokens = tokenize(query).filter((token) => token.length >= MIN_TOKEN_LENGTH);
      if (tokens.length === 0) return exactNumber(query).length;
      let n = 0;
      for (const doc of docs) {
        if (tokens.every((token) => doc.haystack.includes(token))) n += 1;
      }
      if (n > 0) return n;
      const pattern = tokens.join(" ");
      if (pattern.length < HADITH_FUZZY_MIN_QUERY_LENGTH) return 0;
      return getFuse().search(pattern).length;
    },
  };
}

/**
 * A fuzzy index over one dua category's items, for the in-category search bar.
 * Memoize per category list — the bundled corpus is small, so a synchronous build
 * on first search is fine.
 */
export function createDuaSearch(items: DuaItem[]): FuzzyIndex<DuaItem> {
  return createFuzzyIndex(items, DUA_FIELDS);
}

/**
 * A fuzzy index over one zikr category's items, for the in-category search bar.
 */
export function createZikrSearch(items: ZikrItem[]): FuzzyIndex<ZikrItem> {
  return createFuzzyIndex(items, ZIKR_FIELDS);
}

/**
 * Fuzzy-ranked dua list for the duas index filter (title, translation, Arabic,
 * reference, chapter, or category id). Reuses the cached global dua index.
 */
export function searchDuaList(query: string, limit?: number): DuaItem[] {
  const pattern = fusePattern(query);
  if (!pattern) return [];
  const matches = getDuaFuse().search(pattern, limit ? { limit } : undefined);
  return matches.map((match) => match.item.item);
}

/**
 * Fuzzy-ranked zikr list for the zikr index filter (title, translation, Arabic,
 * reference, or category id). Reuses the cached global zikr index.
 */
export function searchZikrList(query: string, limit?: number): ZikrItem[] {
  const pattern = fusePattern(query);
  if (!pattern) return [];
  const matches = getZikrFuse().search(pattern, limit ? { limit } : undefined);
  return matches.map((match) => match.item.item);
}

/**
 * Fuzzy-ranked surah list for the Qur'an index filter (transliteration, English
 * meaning, number, Arabic, or makki/madani). Reuses the cached global surah
 * index. An empty query returns the full list (optionally revelation-filtered).
 */
export function searchSurahList(query: string, options?: number | SearchSurahListOptions): Surah[] {
  const { limit, revelation = "all" } =
    typeof options === "number" ? { limit: options, revelation: "all" as const } : (options ?? {});

  const trimmed = query.trim();
  if (!trimmed) {
    return applySurahRevelationFilter(getSurahMeta(), revelation);
  }

  const exact = exactSurahNumberMatch(trimmed);
  if (exact) {
    const matched = applySurahRevelationFilter([exact], revelation);
    return limit ? matched.slice(0, limit) : matched;
  }

  const pattern = fusePattern(trimmed);
  if (!pattern) return [];

  const matches = getSurahFuse().search(pattern);
  const ranked = applySurahRevelationFilter(
    matches.map((match) => match.item.item),
    revelation,
  );
  return limit ? ranked.slice(0, limit) : ranked;
}

// ── Qur'an ayah index (lazy, heavy — build off the interaction thread) ────────

interface AyahRef {
  surah: number;
  ayah: number;
  surahName: string;
  translation: string;
  transliteration: string;
  arabic: string;
  /** Modern (Imla'i) spelling, so everyday spelling finds the Uthmani ayah. */
  imlaei: string;
}

let ayahFuse: Fuse<FuseDoc<AyahRef>> | null = null;

/** Whether the (heavy) ayah Fuse index has already been built and cached. */
export function isAyahIndexReady(): boolean {
  return ayahFuse !== null;
}

/** Drop the ayah Fuse index (e.g. when leaving Qur'an search) to reclaim heap. */
export function clearAyahIndex(): void {
  ayahFuse = null;
}

/**
 * Build (once) the Fuse index over all 6,236 ayahs by pairing the bundled
 * translation, transliteration, and Arabic text per surah — so an Arabic-script
 * query finds the ayah, not just its surah name. Normalizing ~18k strings on
 * first call is the heavy part, so callers defer it via `runWhenIdle`;
 * afterwards it is a cached in-memory fuzzy search.
 *
 * Dynamic-imports `@/lib/quran` so the ~9 MB ayah JSON require-map stays out of
 * the shared web `__common` chunk until Qur'an search runs.
 */
function getAyahFuse(): Fuse<FuseDoc<AyahRef>> {
  if (ayahFuse) return ayahFuse;
  if (quranModuleForTests) {
    ayahFuse = buildAyahFuse(quranModuleForTests, imlaeiTextForTests);
    return ayahFuse;
  }
  throw new Error("Ayah index not ready — call ensureAyahFuse() first");
}

function buildAyahFuse(
  quran: typeof import("@/lib/quran"),
  imlaei: ImlaeiText | undefined,
): Fuse<FuseDoc<AyahRef>> {
  const refs: AyahRef[] = [];
  for (const surah of getSurahMeta()) {
    const translation = quran.getBundledEdition(QURAN_SEARCH_EDITION, surah.number);
    const transliteration = quran.getTransliteration(surah.number);
    const ayahs = quran.getSurahAyahs(surah.number);
    for (let a = 1; a <= surah.ayahCount; a++) {
      refs.push({
        surah: surah.number,
        ayah: a,
        surahName: surah.nameTransliteration,
        translation: translation[String(a)] ?? "",
        transliteration: transliteration[String(a)] ?? "",
        arabic: ayahs[a - 1]?.arabic ?? "",
        imlaei: imlaei?.get(`${surah.number}:${a}`) ?? "",
      });
    }
  }
  return makeFuse(refs, [
    { key: "translation", weight: 2, get: (r) => r.translation },
    { key: "translit", weight: 2, get: (r) => r.transliteration },
    { key: "arabic", weight: 2, get: (r) => r.arabic },
    { key: "imlaei", weight: 2, get: (r) => r.imlaei },
  ]);
}

let ayahFuseBuild: Promise<void> | null = null;

/**
 * Ensure the heavy ayah Fuse index is built (loads Qur'an JSON chunk on web).
 * Concurrent callers share one build. The Imla'i text only adds modern-spelling
 * matches: if its chunk fails to load, the index is built without it.
 */
export function ensureAyahFuse(): Promise<void> {
  if (ayahFuse) return Promise.resolve();
  if (!ayahFuseBuild) {
    ayahFuseBuild = Promise.all([
      quranModuleForTests ?? import("@/lib/quran"),
      imlaeiTextForTests ?? ensureImlaeiSearchText().catch(() => undefined),
    ])
      .then(([quran, imlaei]) => {
        ayahFuse = buildAyahFuse(quran, imlaei);
      })
      .finally(() => {
        ayahFuseBuild = null;
      });
  }
  return ayahFuseBuild;
}

// ── Public search API ────────────────────────────────────────────────────────

function searchSurahs(query: string, limit: number) {
  return fuseSearch(getSurahFuse(), query, limit, (surah) => ({
    key: `quran-surah:${surah.number}`,
    category: "quran",
    title: surah.nameTransliteration,
    subtitle: surah.nameEnglish,
    arabic: surah.nameArabic,
    href: "/quran/[surah]",
    params: { surah: String(surah.number) },
  }));
}

function searchHadith(query: string, limit: number) {
  const prefs = preferencesStore.getState().prefs;
  return fuseSearch(getHadithFuse(), query, limit, (item) => ({
    key: `hadith:${item.id}`,
    category: "hadith",
    title: item.reference,
    subtitle: resolveHadithTranslation(item, prefs),
    arabic: item.arabic,
    reference: item.narrator,
    badge: item.grade ? capitalize(item.grade) : undefined,
    href: "/hadith/[collection]",
    params: { collection: item.collection },
  }));
}

function searchDuas(query: string, limit: number) {
  return fuseSearch(getDuaFuse(), query, limit, (item) => ({
    key: `dua:${item.id}`,
    category: "dua",
    title: item.title,
    subtitle: scriptureSubtitle(item),
    arabic: item.arabic,
    reference: item.reference,
    badge: item.reference,
    href: "/dua/detail/[id]",
    params: { id: item.id },
  }));
}

function searchZikr(query: string, limit: number) {
  return fuseSearch(getZikrFuse(), query, limit, (item): SearchResult => {
    const quran = zikrQuranDestination(item.id);
    if (quran) {
      const params: Record<string, string> = { surah: String(quran.surah) };
      if (quran.ayah != null) params.ayah = String(quran.ayah);
      return {
        key: `zikr:${item.id}`,
        category: "zikr",
        title: item.title,
        subtitle: scriptureSubtitle(item),
        arabic: item.arabic,
        reference: item.reference,
        badge: item.reference,
        href: "/quran/[surah]",
        params,
      };
    }
    return {
      key: `zikr:${item.id}`,
      category: "zikr",
      title: item.title,
      subtitle: scriptureSubtitle(item),
      arabic: item.arabic,
      reference: item.reference,
      badge: item.reference,
      href: "/zikr/detail/[id]",
      params: { id: item.id },
    };
  });
}

function searchNames(query: string, limit: number) {
  return fuseSearch(getNameFuse(), query, limit, (item) => ({
    key: `name:${item.id}`,
    category: "name",
    title: item.transliteration,
    subtitle: item.meaning ?? scriptureSubtitle(item),
    arabic: item.arabic,
    badge: `${getNamePosition().get(item.id) ?? ""}/99`,
    href: "/names-of-allah",
  }));
}

function searchDuroods(query: string, limit: number) {
  return fuseSearch(getDuroodFuse(), query, limit, (item) => ({
    key: `durood:${item.id}`,
    category: "durood",
    title: item.title,
    subtitle: scriptureSubtitle(item),
    arabic: item.arabic,
    reference: item.reference,
    badge: item.reference,
    href: "/duroods/[id]",
    params: { id: item.id },
  }));
}

/**
 * Search the Qur'an ayah full-text index. Heavy on the very first call (builds
 * the Fuse index); callers should defer it so lighter results paint first.
 */
export function searchQuranAyahs(query: string, limit = DEFAULT_AYAH_LIMIT): SearchGroup {
  const { results, total } = fuseSearch(getAyahFuse(), query, limit, (ref) => ({
    key: `quran-ayah:${ref.surah}:${ref.ayah}`,
    category: "quran",
    title: ref.surahName,
    subtitle: ref.translation,
    arabic: ref.arabic,
    badge: `${ref.surah}:${ref.ayah}`,
    href: "/quran/[surah]",
    params: { surah: String(ref.surah), ayah: String(ref.ayah) },
  }));
  return { category: "quran", results, total };
}

const EMPTY_GUIDE_GROUPS: Record<"learn", { results: SearchResult[]; total: number }> = {
  learn: { results: [], total: 0 },
};

function assembleLightGroups(
  query: string,
  perGroupLimit: number,
  guides: typeof EMPTY_GUIDE_GROUPS,
): SearchGroup[] {
  const byCategory: Record<SearchCategory, { results: SearchResult[]; total: number }> = {
    quran: searchSurahs(query, perGroupLimit),
    hadith: searchHadith(query, perGroupLimit),
    dua: searchDuas(query, perGroupLimit),
    zikr: searchZikr(query, perGroupLimit),
    name: searchNames(query, perGroupLimit),
    durood: searchDuroods(query, perGroupLimit),
    ...guides,
    // Settings are searched by the screen (needs the UI locale + live values).
    settings: { results: [], total: 0 },
    // NF-3.21 personal notes are searched by the screen from the notes store (local only).
    notes: { results: [], total: 0 },
    // NF-3.22 roots come from the on-device index, merged in by the screen.
    roots: { results: [], total: 0 },
  };

  return SEARCH_CATEGORY_ORDER.map((category) => ({ category, ...byCategory[category] })).filter(
    (group) => group.total > 0,
  );
}

/**
 * Instant fuzzy search over core corpora only (no Learn guides, no Qur'an ayah
 * full-text). Pair with {@link searchLightWithGuides} from `@/lib/search-with-guides`
 * on the universal search screen.
 */
export function searchLight(query: string, perGroupLimit = DEFAULT_GROUP_LIMIT): SearchGroup[] {
  if (fusePattern(query) === "") return [];
  return assembleLightGroups(query, perGroupLimit, EMPTY_GUIDE_GROUPS);
}

/**
 * Full synchronous search (light sources + Qur'an ayahs merged into the Qur'an
 * group, surah matches first). Convenient for tests and non-interactive callers;
 * the search screen uses `@/lib/search-with-guides` + {@link searchQuranAyahs}.
 */
export function searchAll(query: string, perGroupLimit = DEFAULT_GROUP_LIMIT): SearchGroup[] {
  if (fusePattern(query) === "") return [];

  const guides = searchGuideGroupsForTests
    ? searchGuideGroupsForTests(query, perGroupLimit)
    : EMPTY_GUIDE_GROUPS;

  const light = assembleLightGroups(query, perGroupLimit, guides);
  const ayahs = searchQuranAyahs(query, perGroupLimit);
  if (ayahs.total === 0) return light;

  const hasQuran = light.some((group) => group.category === "quran");
  const groups: SearchGroup[] = hasQuran
    ? light.map((group) =>
        group.category === "quran"
          ? {
              category: "quran",
              results: [...group.results, ...ayahs.results].slice(0, perGroupLimit),
              total: group.total + ayahs.total,
            }
          : group,
      )
    : [ayahs, ...light];

  return SEARCH_CATEGORY_ORDER.map((category) =>
    groups.find((group) => group.category === category),
  ).filter((group): group is SearchGroup => Boolean(group));
}
