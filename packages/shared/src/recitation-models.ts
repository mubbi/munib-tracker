import data from "./recitation-models.json";

/**
 * Pinned on-device listener files for Qur'an practice (D5, D18, D91). The
 * catalog lives in `recitation-models.json`. The app reads it through
 * `apps/app/src/constants/recitation-models.ts`, the app's web and eval scripts
 * read the JSON directly, and the admin console uses it to list the files whose
 * download sources ops can manage (`model_sources` in remote config).
 *
 * A file's identity is its SHA-256. A URL from anywhere (the pin, a mirror, an
 * admin source) is only a place to fetch those exact bytes, and every download is
 * checked against the pinned size and digest before use.
 */

export type RecitationEngineId = "tilawa-zipformer" | "tilawa-fastconformer";

export const RECITATION_ENGINE_IDS: readonly RecitationEngineId[] = [
  "tilawa-zipformer",
  "tilawa-fastconformer",
];

export type RecitationModelFileData = {
  /** Stored file name under `recitation-models/` (native) or the cache key (web). */
  fileName: string;
  /** The original pinned source (a GitHub release asset). */
  url: string;
  /**
   * Public copies of the same bytes, pinned to an immutable commit, tried in order
   * after {@link url} (D91). Every one was checked against `sha256` when added.
   */
  mirrors: string[];
  /**
   * Browser source for a file this app does not self-host (D18): a public,
   * CORS-enabled mirror pinned to an immutable commit. Absent → same-origin copy.
   */
  webUrl?: string;
  bytes: number;
  sha256: string;
  md5: string;
  /** Loaded by the engine as JSON (corpus, assets) rather than handed to ORT as a model. */
  kind: "model" | "json" | "text";
};

export type RecitationEngineData = {
  /** Pinned @tilawa/core + asset revision. Changing any file changes this. */
  version: string;
  /**
   * Whether this listener may mark a word "try again" / "missed". Only after its D11
   * proof (docs/proofs/quran-practice-listener.md); otherwise flags degrade to "not sure".
   */
  confirmedMismatchEnabled: boolean;
  supportsCorrection: boolean;
  webHosted: boolean;
  files: RecitationModelFileData[];
};

export type RecitationModelCatalog = {
  /** `@tilawa/core` the Zipformer v3 listener runs on (`createEngine`, event schema v1). */
  tilawaCoreVersion: string;
  /**
   * `@tilawa/core` 0.4.0, installed as `@tilawa/core-legacy`: only FastConformer's free
   * recitation (recite-to-find) and the eval scripts still use it (2.x has no FastConformer).
   */
  tilawaLegacyCoreVersion: string;
  ortWebVersion: string;
  engines: Record<RecitationEngineId, RecitationEngineData>;
};

export const RECITATION_MODEL_CATALOG = data as RecitationModelCatalog;

/** Every pinned file with its engine, in catalog order (admin model sources). */
export function listRecitationModelFiles(): Array<
  RecitationModelFileData & { engine: RecitationEngineId }
> {
  return RECITATION_ENGINE_IDS.flatMap((engine) =>
    RECITATION_MODEL_CATALOG.engines[engine].files.map((file) => ({ ...file, engine })),
  );
}
