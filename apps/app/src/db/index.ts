import { sealPrivateStoresAtRest } from "./device-seal";
import { DB_KEYS, RESET_KEYS } from "./keys";
import { runMigrations } from "./migrations";
import { removeKeyTree, updateJSON } from "./store";

export { createId } from "./id";
export { DB_KEYS } from "./keys";
export { ContinueRepository } from "./repositories/continue-repository";
export { HadithRepository } from "./repositories/hadith-repository";
export { LocationRepository } from "./repositories/location-repository";
export { PrayerRepository } from "./repositories/prayer-repository";
export { PreferencesRepository } from "./repositories/preferences-repository";
export { QazaRepository } from "./repositories/qaza-repository";
export { QuranCacheRepository } from "./repositories/quran-cache-repository";
export { QuranCompanionPrefsRepository } from "./repositories/quran-companion-prefs-repository";
export { QuranMemorizationRepository } from "./repositories/quran-memorization-repository";
export { QuranPracticeRepository } from "./repositories/quran-practice-repository";
export { QuranRepository } from "./repositories/quran-repository";
export { QuranStudyCacheRepository } from "./repositories/quran-study-cache-repository";
export { ReverseGeocodeCacheRepository } from "./repositories/reverse-geocode-cache-repository";
export { TombstoneRepository } from "./repositories/tombstone-repository";
export { WeatherCacheRepository } from "./repositories/weather-cache-repository";
export { ZakatCalculatorRepository } from "./repositories/zakat-calculator-repository";
export { ZikrRepository } from "./repositories/zikr-repository";

let initPromise: Promise<void> | null = null;

/**
 * After the schema migrations: seal the D46 private stores at rest
 * (`device-seal.ts`). When a blob this device can't open was dropped (an OS
 * backup restored onto a new phone), the next sync pulls everything once: the
 * restored pull cursor would otherwise skip the vault keyring, which unlocking
 * here needs. Dropping `pullVersion` is the sync engine's own "cursor ignored
 * once" path (`SYNC_PULL_VERSION` in `sync/sync-engine.ts`), which never
 * re-applies an already-handled reset.
 */
async function sealPrivateDataAtRest(): Promise<void> {
  const { discarded } = await sealPrivateStoresAtRest();
  if (discarded.length === 0) return;
  await updateJSON<Record<string, unknown>>(DB_KEYS.syncMetadata, {}, (meta) => {
    const { pullVersion: _fullPullOnce, ...rest } = meta;
    return rest;
  });
}

/** Initializes the local database once per app session (runs pending migrations). */
export function initDatabase(): Promise<void> {
  if (!initPromise) {
    initPromise = runMigrations()
      .then(sealPrivateDataAtRest)
      .catch((error) => {
        // Don't cache a failed migration — clearing the promise lets the next
        // caller retry instead of permanently bricking every store's load().
        initPromise = null;
        throw error;
      });
  }
  return initPromise;
}

/**
 * Wipes all locally stored data (used when deleting an account). Derives the key
 * list from {@link RESET_KEYS} so every persisted key except the schema marker is
 * cleared automatically as new features are added — no key can be forgotten here.
 */
export async function resetDatabase(): Promise<void> {
  await Promise.all(RESET_KEYS.map((key) => removeKeyTree(key)));
}
