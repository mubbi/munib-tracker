import {
  RECITATION_MODEL_CATALOG,
  type RecitationEngineData,
  type RecitationModelFileData,
} from "@munib-tracker/shared/recitation-models";
import type { ModelSources } from "@munib-tracker/shared/remote-config";

import type { EngineId } from "@/lib/quran-companion/types";

const data = RECITATION_MODEL_CATALOG;

/**
 * Pinned on-device listener files (§4.1, decision D5). The data lives in
 * `packages/shared/src/recitation-models.json` — one source of truth shared with
 * the web build script (`scripts/fetch-recitation-models.mjs`) and the admin
 * console. There is no remote catalogue of models: a newer model reaches people
 * only through an app release that changes it. Admins can change only where the
 * pinned bytes come from (D91, {@link modelDownloadSources}).
 * "Update available" (§9.5) means the stored manifest's `version` differs.
 *
 * Every URL is immutable: a GitHub release tag, an exact npm version (jsDelivr /
 * unpkg), a commit, or a versioned tilawa.dev/v3 path — never `latest` or a branch.
 * SHA-256 values are GitHub's published digests or the ones `@tilawa/core` pins;
 * MD5 values were computed from the same verified downloads so native code can
 * verify with `File.digest("MD5")` (lowercase hex) without reading the file into JS.
 *
 * Where the files come from (D91 — tried in order, the next on any failure,
 *   every one checked against the pinned digest):
 * 1. Admin sources from remote config (`model_sources`, keyed by SHA-256).
 * 2. Native: the pinned `url`. Web: see below.
 * 3. `mirrors`: public copies at immutable paths.
 * 4. Native, `webHosted` engines only: this app's own web copy
 *    ({@link appHostedModelUrl}) — the one source we control.
 *
 * - The web cannot use GitHub release assets: they send no CORS headers, so a
 *   browser `fetch` is blocked. Zipformer (`webHosted`, no `webUrl`) is downloaded
 *   and checksum-verified at web build time and served from this app's own origin
 *   under {@link WEB_MODEL_BASE}, with Tilawa's MIT licence and notice alongside.
 * - FastConformer on the web (D18): no self-hosting and no CDN of our own — each
 *   file carries a `webUrl` on the public CC-BY-4.0 Hugging Face mirror
 *   `acibZ/tilawa-quran-onnx`, pinned to commit 0cd79471… (CORS `*`). The
 *   mirror's bytes were checked against these same SHA-256 values (2026-11-23).
 *
 * Engines (D92): Zipformer is the tilawa-v3 lite model on `@tilawa/core` 2.x
 * (MIT weights; `ref-v3` from the Tanzil text). FastConformer still runs on
 * `@tilawa/core` 0.4.0 (the `@tilawa/core-legacy` alias): NVIDIA CC-BY-4.0
 * weights, MIT text assets, and an NPL-1.2 phoneme vocabulary inside that
 * package — so practice stays free, with no ads and no paywall.
 */

/**
 * `onnxruntime-web` version the web listener loads. Must equal the installed
 * package: `scripts/copy-ort-wasm.mjs` refuses to build otherwise and
 * `recitation-models.test.ts` checks it too.
 */
export const ORT_WEB_VERSION: string = data.ortWebVersion;

/**
 * Same-origin folder of the ORT web runtime, versioned because `/ort/*` is served
 * as immutable (vercel.json) — a new runtime must never share a URL with the old.
 */
export const ORT_WEB_BASE = `/ort/${ORT_WEB_VERSION}/`;

/** Same-origin folder the web build serves listener files from. */
export const WEB_MODEL_BASE = "/recitation-models/";

export type RecitationModelFile = RecitationModelFileData;

export type RecitationModelSpec = {
  engine: EngineId;
  /** Pinned @tilawa/core + asset revision. Changing any file changes this. */
  version: string;
  files: RecitationModelFile[];
  /**
   * Whether this engine build's correction issues may paint a word "try again".
   * Zipformer a0w: proven on desktop against real recitation (§17). FastConformer
   * has no correction mode, so it can only follow along.
   */
  confirmedMismatchEnabled: boolean;
  /** Whether the engine supports Tilawa's correction mode at all. */
  supportsCorrection: boolean;
  /** Served from this app's origin on the web (see the module comment). */
  webHosted: boolean;
};

function spec(engine: EngineId): RecitationModelSpec {
  const raw: RecitationEngineData = data.engines[engine];
  return { ...raw, engine };
}

export const RECITATION_MODELS: Record<EngineId, RecitationModelSpec> = {
  "tilawa-zipformer": spec("tilawa-zipformer"),
  "tilawa-fastconformer": spec("tilawa-fastconformer"),
};

/** Same-origin URL of a listener file on the web, versioned so a new pin never reuses a stale copy. */
export function webModelUrl(engine: EngineId, file: RecitationModelFile): string {
  return `${WEB_MODEL_BASE}${engine}/${file.sha256.slice(0, 12)}/${file.fileName}`;
}

/**
 * Where the browser downloads a listener file: the pinned public mirror when the
 * file has one (D18 — FastConformer, from the CC-BY-4.0 Hugging Face mirror
 * `acibZ/tilawa-quran-onnx` at an immutable commit), else the same-origin copy.
 * Either way the bytes are SHA-256-checked against this pin before use.
 */
export function webSourceUrl(engine: EngineId, file: RecitationModelFile): string {
  return file.webUrl ?? webModelUrl(engine, file);
}

/**
 * Origin of the deployed web app — the same value as `SEO_ORIGIN`
 * (`config/seo.ts`), read here so this module stays free of the SEO graph.
 */
const APP_ORIGIN = (process.env.EXPO_PUBLIC_APP_URL ?? "https://my.munibtracker.app").replace(
  /\/+$/,
  "",
);

/**
 * The web app's own copy of a `webHosted` file (no `webUrl`) as an absolute URL,
 * or null when the web app doesn't host it. The web build fetches and SHA-256
 * checks these files from the pinned sources, and refuses to deploy if they don't
 * match — so as long as the current web deploy shares this pin, native apps keep a
 * source that doesn't depend on any third party. A newer pin on the web just
 * means 404 here, and the chain moves on.
 */
export function appHostedModelUrl(engine: EngineId, file: RecitationModelFile): string | null {
  if (!RECITATION_MODELS[engine].webHosted || file.webUrl) return null;
  return APP_ORIGIN + webModelUrl(engine, file);
}

/**
 * Every place to fetch one pinned file, in order (D91): admin sources first, then
 * the platform's bundled source, then the pinned mirrors, then (native) the web
 * app's own copy; duplicates dropped. The web skips the GitHub release `url` —
 * release assets send no CORS headers — and already starts from its own copy.
 */
export function modelDownloadSources(
  engine: EngineId,
  file: RecitationModelFile,
  adminSources: ModelSources,
  platform: "native" | "web",
): string[] {
  const bundled = platform === "web" ? webSourceUrl(engine, file) : file.url;
  const own = platform === "native" ? appHostedModelUrl(engine, file) : null;
  const ordered = [...(adminSources[file.sha256] ?? []), bundled, ...file.mirrors];
  if (own) ordered.push(own);
  return [...new Set(ordered)];
}

/** Hosts the privacy card names for an engine's downloads (§10 Privacy), in source order. */
export function modelSourceHosts(
  engine: EngineId,
  adminSources: ModelSources,
  platform: "native" | "web",
): string[] {
  const hosts = RECITATION_MODELS[engine].files.flatMap((file) =>
    modelDownloadSources(engine, file, adminSources, platform).map((url) =>
      url.startsWith("/") ? null : new URL(url).host,
    ),
  );
  return [...new Set(hosts.filter((h): h is string => h != null))];
}

/** Total download size of an engine, in bytes. */
export function engineDownloadBytes(engine: EngineId): number {
  return RECITATION_MODELS[engine].files.reduce((sum, f) => sum + f.bytes, 0);
}

/** Size shown in copy, in whole MB. */
export function engineDownloadMb(engine: EngineId): number {
  return Math.round(engineDownloadBytes(engine) / (1024 * 1024));
}

export const DEFAULT_ENGINE: EngineId = "tilawa-zipformer";

/**
 * `@tilawa/core` registry tier of the pinned Zipformer model (`MODEL_REGISTRY`). The
 * engine and the warm-up read its manifest (graph inputs, state shapes) from the
 * package, after checking that its SHA-256 is the pinned one.
 */
export const TILAWA_V3_MODEL_ID = "tilawa-v3-lite-c16-l256-int8";
