import { appQueryClient } from "@munib-tracker/api-client";

import { DB_KEYS } from "@/db/keys";
import { byteSizeOfKeyTree, removeKeyTree } from "@/db/store";
import { clearAudioCache, getAudioCacheInfo } from "@/lib/audio-cache";
import { isIndoPakAvailable } from "@/lib/indopak/config";
import { forgetIndoPakPack } from "@/lib/indopak/pack";
import { deleteStoredPack, storedPackBytes } from "@/lib/indopak/pack-store";
import { clearQcfFontCache, getQcfFontCacheInfo } from "@/lib/qcf-font-cache";
import { recitationModelBytesOnDisk } from "@/lib/quran-companion/model/model-store";
import { deleteStoredMorphology, storedMorphologyBytes } from "@/lib/quran-morphology/raw-store";

/**
 * Offline download / cache manager (NF-1.14). Lists the rebuildable caches
 * (fetched Qur'an editions, the Qur'an script pack, hadith collections, audio +
 * location lookups) with
 * their on-device size and lets the user clear them. User data (logs, bookmarks,
 * favorites) is never touched here — only caches that refetch on demand.
 *
 * The "audio" group spans both AsyncStorage (HEAD-estimated durations) and the
 * downloaded MP3s themselves — native files or the web Cache Storage bucket, both
 * read via {@link getAudioCacheInfo}.
 */

export interface CacheGroup {
  id: string;
  labelKey: string;
  keys: string[];
}

export interface CacheGroupSize extends CacheGroup {
  bytes: number;
  /** Cached file count — set for audio, where opaque web clips have no readable size. */
  count?: number;
}

export const CACHE_GROUPS: CacheGroup[] = [
  {
    id: "quran",
    labelKey: "offlineData.quran",
    // Editions/tafsir plus ayah-study caches (tajweed / word-by-word).
    keys: [DB_KEYS.quranEditionCache, DB_KEYS.quranStudyCache],
  },
  {
    id: "mushafFonts",
    labelKey: "offlineData.mushafFonts",
    keys: [],
  },
  {
    // The hosted Qur'an script pack (Indo-Pak / Imla'i text, Indo-Pak layouts and
    // face) — files outside AsyncStorage; listed only in builds that host a pack.
    id: "quranScripts",
    labelKey: "offlineData.quranScripts",
    keys: [],
  },
  {
    // NF-3.22: the Quranic Arabic Corpus file (outside AsyncStorage) + its on-device index.
    id: "quranRoots",
    labelKey: "offlineData.quranRoots",
    keys: [DB_KEYS.quranRootIndex],
  },
  { id: "hadith", labelKey: "offlineData.hadith", keys: [DB_KEYS.hadithBookCache] },
  { id: "audio", labelKey: "offlineData.audio", keys: [DB_KEYS.audioDurationCache] },
  {
    id: "location",
    labelKey: "offlineData.location",
    keys: [DB_KEYS.reverseGeocodeCache, DB_KEYS.weatherCache],
  },
];

/** Reads the on-device byte size of each cache group. */
export async function getCacheSummary(): Promise<CacheGroupSize[]> {
  const summary: CacheGroupSize[] = [];
  for (const group of CACHE_GROUPS) {
    if (group.id === "quranScripts" && !isIndoPakAvailable()) continue;
    let bytes = 0;
    for (const key of group.keys) {
      bytes += await byteSizeOfKeyTree(key);
    }
    let count = 0;
    if (group.id === "audio") {
      const downloaded = await getDownloadedAudio();
      bytes += downloaded.bytes;
      count = downloaded.count;
    }
    if (group.id === "quranRoots") {
      const fileBytes = await storedMorphologyBytes();
      bytes += fileBytes;
      count = fileBytes > 0 ? 1 : 0;
    }
    if (group.id === "quranScripts") bytes += await storedPackBytes();
    if (group.id === "mushafFonts") {
      const mushafFonts = await getQcfFontCacheInfo();
      bytes += mushafFonts.bytes;
      count = mushafFonts.count;
    }
    summary.push({ ...group, bytes, count });
  }
  return summary;
}

/** On-device size + file count of downloaded audio (native files or web cache). */
async function getDownloadedAudio(): Promise<{ bytes: number; count: number }> {
  return getAudioCacheInfo();
}

/** Deletes every downloaded audio clip (native files or web cache). */
export async function clearDownloadedAudio(): Promise<void> {
  await clearAudioCache();
}

/** Removes the given cache keys (safe — they refetch on demand). */
export async function clearCacheKeys(keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => removeKeyTree(key)));
  // The root index is derived from a file kept outside AsyncStorage: clear both
  // together so the next root search offers the download again (NF-3.22).
  if (keys.includes(DB_KEYS.quranRootIndex)) {
    await deleteStoredMorphology();
    // Lazy: keeps the root engine out of the settings bundle graph.
    const { resetQuranRootsStore } = await import("@/stores/quran-roots-store");
    resetQuranRootsStore();
  }
}

/**
 * Deletes the stored Qur'an script pack and forgets what this session loaded from
 * it (loader memo + the `["indopak", …]` queries), so the next use downloads again.
 */
export async function clearDownloadedScriptPack(): Promise<void> {
  await deleteStoredPack();
  forgetIndoPakPack();
  appQueryClient.removeQueries({ queryKey: ["indopak"] });
}

/** Deletes cached mushaf page fonts (native files or web cache). */
export async function clearDownloadedQcfFonts(): Promise<void> {
  await clearQcfFontCache();
}

/**
 * Bytes of the on-device Qur'an listener (practice). Reported on Offline data as a
 * read-only row — deliberately NOT a cache group, so "Clear all" never deletes it.
 * Removing the model is a separate decision, made on Settings → Qur'an practice.
 */
export async function getRecitationListenerBytes(): Promise<number> {
  try {
    return await recitationModelBytesOnDisk();
  } catch {
    return 0;
  }
}

/** Human-readable size, e.g. 1536 → "1.5 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
