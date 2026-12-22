import {
  APP_VERSION_PLATFORMS,
  type AppVersionPlatform,
  isAppVersionPlatform,
} from "@munib-tracker/shared/app-version-platforms";
import { listRecitationModelFiles } from "@munib-tracker/shared/recitation-models";
import {
  buildRemoteConfig,
  MODEL_SOURCES_MAX_URLS_PER_FILE,
  type ModelSources,
  parseModelSourceUrl,
  parseRemoteConfigBanner,
  REMOTE_CONFIG_BANNER_MAX_LENGTH,
  REMOTE_CONFIG_SWITCHES,
  type RemoteConfig,
  type RemoteConfigBanner,
  type RemoteConfigSwitch,
} from "@munib-tracker/shared/remote-config";

/**
 * Admin side of remote config (DECISIONS D85): form parsing and state summaries.
 * Pure — storage contract and served shape live in `@munib-tracker/shared/remote-config`.
 */

export function isRemoteConfigSwitch(value: unknown): value is RemoteConfigSwitch {
  return typeof value === "string" && (REMOTE_CONFIG_SWITCHES as readonly string[]).includes(value);
}

export type ParsedBannerForm = { ok: true; banner: RemoteConfigBanner } | { ok: false };

/**
 * Banner editor input → a stored banner with a fresh `id` (so users who
 * dismissed the previous one see the new one). No platforms ticked, or every
 * platform ticked, means "all" (`platforms: null`). Validated by round-tripping
 * through the shared parser the API and app use, so admin can never store a
 * banner they would drop.
 */
export function parseBannerForm(
  raw: { message?: unknown; severity?: unknown; platforms?: unknown[] },
  id: string,
): ParsedBannerForm {
  const message = typeof raw.message === "string" ? raw.message.replace(/\r\n/g, "\n").trim() : "";
  if (!message || message.length > REMOTE_CONFIG_BANNER_MAX_LENGTH) return { ok: false };
  const picked = (raw.platforms ?? []).filter(
    (p): p is AppVersionPlatform => typeof p === "string" && isAppVersionPlatform(p),
  );
  if ((raw.platforms ?? []).length !== picked.length) return { ok: false };
  const unique = [...new Set(picked)];
  const platforms =
    unique.length === 0 || unique.length === APP_VERSION_PLATFORMS.length ? null : unique;
  const candidate = { id, message, severity: raw.severity, platforms };
  const banner = parseRemoteConfigBanner(candidate);
  if (!banner || banner.message !== message) return { ok: false };
  return { ok: true, banner };
}

/** True when `sha256` names a file in the app's pinned listener catalog (D91). */
export function isKnownModelFile(sha256: unknown): sha256 is string {
  return typeof sha256 === "string" && listRecitationModelFiles().some((f) => f.sha256 === sha256);
}

export type ParsedModelSourcesForm = { ok: true; urls: string[] } | { ok: false };

/**
 * Model-sources textarea → https URLs (D91), one per line; blank lines ignored,
 * duplicates dropped. Any line that isn't a usable https URL rejects the whole
 * form, so a typo never silently disappears. No lines = clear this file's sources.
 */
export function parseModelSourcesForm(raw: unknown): ParsedModelSourcesForm {
  const text = typeof raw === "string" ? raw : "";
  const urls: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const url = parseModelSourceUrl(line);
    if (!url) return { ok: false };
    if (!urls.includes(url)) urls.push(url);
  }
  if (urls.length > MODEL_SOURCES_MAX_URLS_PER_FILE) return { ok: false };
  return { ok: true, urls };
}

/** `sources` with one file's URLs replaced (an empty list removes the file). */
export function withModelSources(sources: ModelSources, sha256: string, urls: string[]) {
  const next: ModelSources = { ...sources };
  if (urls.length) next[sha256] = urls;
  else delete next[sha256];
  return next;
}

export type RemoteConfigRowView = {
  key: string;
  value: unknown;
  updatedAt: Date;
  updatedByEmail: string | null;
};

export type RemoteConfigState = {
  config: RemoteConfig;
  switchesOff: RemoteConfigSwitch[];
  /** Latest change across all rows (null when nothing was ever stored). */
  lastChange: { at: Date; by: string | null } | null;
};

export function describeRemoteConfig(rows: readonly RemoteConfigRowView[]): RemoteConfigState {
  const config = buildRemoteConfig(rows);
  const switchesOff = REMOTE_CONFIG_SWITCHES.filter((name) => !config.switches[name]);
  const latest = rows.reduce<RemoteConfigRowView | null>(
    (best, row) => (!best || row.updatedAt > best.updatedAt ? row : best),
    null,
  );
  return {
    config,
    switchesOff,
    lastChange: latest ? { at: latest.updatedAt, by: latest.updatedByEmail } : null,
  };
}

/** Attention count: switches turned off, plus one for a live critical banner. */
export function remoteConfigAttentionCount(state: RemoteConfigState): number {
  return state.switchesOff.length + (state.config.banner?.severity === "critical" ? 1 : 0);
}
