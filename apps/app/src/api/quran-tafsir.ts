import {
  getTafsirEdition,
  type QuranTafsirEditionDef,
  resolveDefaultTafsirId,
  tafsirEditionsForLanguage,
} from "@munib-tracker/shared/i18n";

import { hasEditionAyahs, isFawazSurahPayload } from "@/api/quran-remote";
import { QuranCacheRepository } from "@/db";
import { shouldCacheQuranEditions } from "@/lib/cache-prefs";
import {
  isConnectivityError,
  reportOssContentDownloadFailure,
} from "@/lib/report-oss-content-download-failure";
import { fetchStaticJson } from "@/lib/static-json-fetch";

/**
 * On-demand ayah tafsir (spa5k/tafsir_api + fawaz Siraj). Cache-first over
 * AsyncStorage via {@link QuranCacheRepository} (one shard per surah) with a
 * `tafsir:` id prefix so keys never collide with translation edition caches.
 */

/**
 * spa5k/tafsir_api tracks `main`, not a pinned commit: upstream fills empty
 * surahs and corrects misplaced commentary there (the old v1.2.3 pin served
 * `[]` for the whole Indonesian Jalalayn). Payloads are guarded by the size cap,
 * {@link isSpa5kSurahPayload} and the empty check before they are cached.
 */
const SPA5K_BASE = "https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir";
/**
 * fawazahmed0/quran-api has no tags: its `1` branch is the published v1 API,
 * which the maintainer keeps fixing and extending, so it stays on `@1` and is
 * guarded by the size cap + {@link isFawazSurahPayload} instead.
 */
const FAWAZ_BASE = "https://cdn.jsdelivr.net/gh/fawazahmed0/quran-api@1/editions";
const ALQURAN_CLOUD_BASE = "https://api.alquran.cloud/v1/surah";
const SPA5K_PROVIDER = "spa5k/tafsir_api";
const FAWAZ_PROVIDER = "fawazahmed0/quran-api";
const ALQURAN_CLOUD_PROVIDER = "api.alquran.cloud";

/**
 * The same tafsir work on api.alquran.cloud, by our edition id. Only list an
 * edition whose text was compared with the spa5k one: names alone mislead
 * (`tafsir-al-jalalayn` is the English translation, not `ar.jalalayn`).
 */
const ALQURAN_CLOUD_EDITIONS: Readonly<Record<string, string>> = {
  "in-tafsir-jalalayn": "id.jalalayn",
  "ar-tafsir-muyassar": "ar.muyassar",
  "ar-tafsir-al-jalalayn": "ar.jalalayn",
  "ar-tafseer-al-qurtubi": "ar.qurtubi",
  "ar-tafsir-al-baghawi": "ar.baghawi",
  "ar-tafsir-al-wasit": "ar.waseet",
  "ar-tafseer-tanwir-al-miqbas": "ar.miqbas",
};

/** Other editions of the same language to try when the chosen one has no text for a surah. */
const MAX_FALLBACK_EDITIONS = 2;

/** Namespace cache keys away from D2 translation editions. */
export function tafsirCacheEditionId(editionId: string): string {
  return editionId.startsWith("tafsir:") ? editionId : `tafsir:${editionId}`;
}

type Spa5kAyah = { ayah?: number; verse?: number; surah?: number; text?: string };
type Spa5kSurahPayload = { ayahs?: Spa5kAyah[] } | Spa5kAyah[];

type FawazVerse = { verse: number; text: string };
type FawazSurahPayload = { chapter?: FawazVerse[]; quran?: FawazVerse[] };

/** @internal Exported for unit tests. */
export function ayahMapFromSpa5kPayload(data: Spa5kSurahPayload): Record<string, string> {
  const ayahs = Array.isArray(data) ? data : (data.ayahs ?? []);
  const out: Record<string, string> = {};
  for (const row of ayahs) {
    const n = row.ayah ?? row.verse;
    const text = row.text?.trim() ?? "";
    if (n == null || text.length === 0) continue;
    out[String(n)] = text;
  }
  return out;
}

function isOptional(value: unknown, type: "number" | "string"): boolean {
  return value === undefined || value === null || typeof value === type;
}

/** Structural check for a spa5k surah file (`{ ayahs: [...] }` or a bare array) before caching. */
export function isSpa5kSurahPayload(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const rows = Array.isArray(data) ? data : (data as { ayahs?: unknown }).ayahs;
  if (rows === undefined) return !Array.isArray(data);
  return (
    Array.isArray(rows) &&
    rows.length <= 286 &&
    rows.every(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        isOptional((row as Spa5kAyah).ayah, "number") &&
        isOptional((row as Spa5kAyah).verse, "number") &&
        isOptional((row as Spa5kAyah).text, "string"),
    )
  );
}

/** Structural check for a spa5k single-ayah file (`{ text }`). */
export function isSpa5kAyahPayload(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    isOptional((data as { text?: unknown }).text, "string")
  );
}

type AlQuranCloudPayload = { data: { ayahs: { numberInSurah: number; text: string }[] } };

/** Structural check for an api.alquran.cloud surah (`{ data: { ayahs: [...] } }`). */
export function isAlQuranCloudPayload(data: unknown): boolean {
  const ayahs = (data as { data?: { ayahs?: unknown } | null } | null)?.data?.ayahs;
  return (
    Array.isArray(ayahs) &&
    ayahs.length <= 286 &&
    ayahs.every(
      (row) =>
        typeof row === "object" &&
        row !== null &&
        typeof (row as { numberInSurah?: unknown }).numberInSurah === "number" &&
        typeof (row as { text?: unknown }).text === "string",
    )
  );
}

function ayahMapFromAlQuranCloudPayload(data: AlQuranCloudPayload): Record<string, string> {
  return ayahMapFromSpa5kPayload(
    data.data.ayahs.map((row) => ({ ayah: row.numberInSurah, text: row.text })),
  );
}

function ayahMapFromFawazPayload(data: FawazSurahPayload): Record<string, string> {
  const verses = data.chapter ?? data.quran ?? [];
  const out: Record<string, string> = {};
  for (const v of verses) {
    if (v.text?.trim()) out[String(v.verse)] = v.text;
  }
  return out;
}

/**
 * Cache-first fetch of one tafsir edition for a surah. Returns ayah-number → text.
 *
 * An empty or failed download is asked for once more, then tried on GitHub raw,
 * then on api.alquran.cloud when it carries the same work.
 */
export async function fetchTafsirSurah(
  editionId: string,
  surah: number,
): Promise<Record<string, string>> {
  const cacheId = tafsirCacheEditionId(editionId);
  const cached = await QuranCacheRepository.get(cacheId, surah);
  if (hasEditionAyahs(cached)) return cached;

  const def = getTafsirEdition(editionId);
  const contentKey = `quran_tafsir:${editionId}:${surah}`;
  const contentMeta = {
    contentId: editionId,
    sourceSlug: def?.slug,
    displayName: def?.name,
    language: def?.language,
    kind: "tafsir" as const,
    direction: def?.direction,
    surah,
    decisionId: "D2",
  };

  if (!def) {
    const error = new Error(`Unknown tafsir edition: ${editionId}`);
    reportOssContentDownloadFailure({
      contentKind: "quran_edition",
      contentKey,
      sourceProvider: SPA5K_PROVIDER,
      sourceUrl: SPA5K_BASE,
      contentMeta,
      errorCode: "unknown_content",
      errorMessage: error.message,
      error,
    });
    throw error;
  }

  const load = async <T>(
    sourceProvider: string,
    url: string,
    validate: (data: unknown) => boolean,
    toAyahMap: (data: T) => Record<string, string>,
  ): Promise<Record<string, string>> =>
    toAyahMap(
      await fetchStaticJson<T>(
        url,
        { contentKind: "quran_edition", contentKey, sourceProvider, contentMeta },
        { validate, isEmpty: (data) => !hasEditionAyahs(toAyahMap(data as T)), retryPrimary: true },
      ),
    );

  let out: Record<string, string>;
  try {
    out =
      def.provider === "fawaz"
        ? await load<FawazSurahPayload>(
            FAWAZ_PROVIDER,
            `${FAWAZ_BASE}/${def.slug}/${surah}.json`,
            isFawazSurahPayload,
            ayahMapFromFawazPayload,
          )
        : await load<Spa5kSurahPayload>(
            SPA5K_PROVIDER,
            `${SPA5K_BASE}/${def.slug}/${surah}.json`,
            isSpa5kSurahPayload,
            ayahMapFromSpa5kPayload,
          );
  } catch (error) {
    const alternate = ALQURAN_CLOUD_EDITIONS[def.id];
    if (!alternate) throw error;
    try {
      out = await load<AlQuranCloudPayload>(
        ALQURAN_CLOUD_PROVIDER,
        `${ALQURAN_CLOUD_BASE}/${surah}/${alternate}`,
        isAlQuranCloudPayload,
        ayahMapFromAlQuranCloudPayload,
      );
    } catch {
      // The edition's own source explains the failure better than its stand-in.
      throw error;
    }
  }

  await QuranCacheRepository.set(cacheId, surah, out, shouldCacheQuranEditions());
  return out;
}

export type TafsirSurah = {
  /** The edition the text belongs to — not always the one asked for; credit this one. */
  editionId: string;
  ayahs: Record<string, string>;
};

/** Same-language editions to stand in for `def`: the language default, then registry order. */
function fallbackEditionIds(def: QuranTafsirEditionDef): string[] {
  const ids = [
    resolveDefaultTafsirId(def.language),
    ...tafsirEditionsForLanguage(def.language).map((edition) => edition.id),
  ].filter((id): id is string => id !== undefined && id !== def.id);
  return [...new Set(ids)].slice(0, MAX_FALLBACK_EDITIONS);
}

/**
 * {@link fetchTafsirSurah}, falling back to another tafsir in the same language
 * when no source has the chosen one for this surah (several upstream editions
 * cover only part of the Qur'an). The result names the edition it came from, so
 * the UI never credits one author with another's words. A connectivity failure
 * is rethrown instead: other editions would fail too, and "Try again" fits.
 */
export async function fetchTafsirSurahWithFallback(
  editionId: string,
  surah: number,
): Promise<TafsirSurah> {
  try {
    return { editionId, ayahs: await fetchTafsirSurah(editionId, surah) };
  } catch (error) {
    const def = getTafsirEdition(editionId);
    if (!def || isConnectivityError(error)) throw error;
    for (const id of fallbackEditionIds(def)) {
      try {
        return { editionId: id, ayahs: await fetchTafsirSurah(id, surah) };
      } catch {
        // Already reported by fetchTafsirSurah; try the next edition.
      }
    }
    throw error;
  }
}

/**
 * Fetch a single ayah when the surah map is missing that ayah (rare fallback).
 */
export async function fetchTafsirAyah(
  editionId: string,
  surah: number,
  ayah: number,
): Promise<string | null> {
  const surahMap = await fetchTafsirSurah(editionId, surah);
  const hit = surahMap[String(ayah)]?.trim();
  if (hit) return hit;

  const def = getTafsirEdition(editionId);
  if (def?.provider !== "spa5k") return null;

  const url = `${SPA5K_BASE}/${def.slug}/${surah}/${ayah}.json`;
  try {
    const data = await fetchStaticJson<{ text?: string }>(
      url,
      {
        contentKind: "quran_edition",
        contentKey: `quran_tafsir:${editionId}:${surah}:${ayah}`,
        sourceProvider: SPA5K_PROVIDER,
        contentMeta: {
          contentId: editionId,
          sourceSlug: def.slug,
          displayName: def.name,
          language: def.language,
          kind: "tafsir",
          surah,
          decisionId: "D2",
        },
      },
      { validate: isSpa5kAyahPayload },
    );
    const text = data.text?.trim() ?? "";
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}
