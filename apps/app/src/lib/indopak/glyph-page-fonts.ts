import * as Font from "expo-font";
import { Platform } from "react-native";

import { tajweedFontFormat } from "@/lib/indopak/color-fonts";
import { loadIndoPakManifest, packBaseUrl, type QpcV4FontFormat } from "@/lib/indopak/pack";
import { dropStoredPackFile, packFontUri } from "@/lib/indopak/pack-store";

/** Pack scripts drawn with one glyph font per page (the other Madinah prints). */
export type GlyphPackScript = "qpc-v1" | "qpc-v4";

/**
 * QPC V1 (1405H) page fonts: the same open mirror as the default V2 fonts
 * (jsDelivr, GitHub raw as the fallback), stored on the device after first use.
 */
export const QPC_V1_FONT_BASE = "https://cdn.jsdelivr.net/gh/nuqayah/qpc-fonts@master/mushaf";
/** Registered page fonts kept in memory; older ones are unloaded (as the V2 cache does). */
const RUNTIME_MAX = 8;

export function glyphPageFontFamily(script: GlyphPackScript, page: number): string {
  return `${script === "qpc-v1" ? "QPC1" : "QPC4"}_P${page}`;
}

/** Registered families → last use (LRU tick). */
const registered = new Map<string, number>();
/** Web: the `FontFace` behind each registered family, so eviction frees its bytes. */
const webFaces = new Map<string, FontFace>();
const inflight = new Map<string, Promise<void>>();
let tick = 0;

/** Where a page font is stored: the open V1 mirror, or the pack's V4 folder for this device. */
async function pageFontSource(
  script: GlyphPackScript,
  page: number,
): Promise<{ base: string; path: string }> {
  if (script === "qpc-v1") {
    return { base: QPC_V1_FONT_BASE, path: `QCF_P${String(page).padStart(3, "0")}.TTF` };
  }
  const manifest = await loadIndoPakManifest();
  const hosted = manifest.files.qpcV4Fonts ?? {};
  const format = tajweedFontFormat(Object.keys(hosted) as QpcV4FontFormat[]);
  const dir = format ? hosted[format]?.dir : undefined;
  if (!dir) throw new Error("No color-tajweed page font this device can draw is hosted");
  return { base: packBaseUrl(), path: `${dir}/p${page}.ttf` };
}

function usesFontFace(): boolean {
  return (
    Platform.OS === "web" && typeof FontFace !== "undefined" && typeof document !== "undefined"
  );
}

async function register(family: string, uri: string): Promise<void> {
  // Web: FontFace rejects bytes it can't use, so a page is never marked ready with empty boxes.
  if (usesFontFace()) {
    const face = await new FontFace(family, `url("${uri}")`).load();
    document.fonts.add(face);
    webFaces.set(family, face);
    return;
  }
  await Font.loadAsync({ [family]: uri });
}

async function unregister(family: string): Promise<void> {
  const face = webFaces.get(family);
  if (face) {
    webFaces.delete(family);
    document.fonts.delete(face);
    return;
  }
  await Font.unloadAsync(family).catch(() => undefined);
}

/** Download (or read from the device) and register one page font. */
async function loadPageFont(script: GlyphPackScript, page: number, family: string): Promise<void> {
  const { base, path } = await pageFontSource(script, page);
  const uri = await packFontUri(base, path);
  try {
    await register(family, uri);
  } catch (error) {
    // Bytes the font loader rejects must not stick on the device: the next try downloads again.
    await dropStoredPackFile(base, path).catch(() => undefined);
    throw error;
  } finally {
    // Web hands out a `blob:` URL per call; the loaded FontFace holds its own copy of the bytes.
    if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
  }
}

async function evictOldest(): Promise<void> {
  while (registered.size > RUNTIME_MAX) {
    let oldest: string | undefined;
    let oldestTick = Number.POSITIVE_INFINITY;
    for (const [family, used] of registered) {
      if (used < oldestTick) {
        oldest = family;
        oldestTick = used;
      }
    }
    if (oldest == null) return;
    registered.delete(oldest);
    await unregister(oldest);
  }
}

export function isGlyphPageFontLoaded(script: GlyphPackScript, page: number): boolean {
  return registered.has(glyphPageFontFamily(script, page));
}

/** Download (once, then from the device) and register a print's page font. */
export function ensureGlyphPageFont(script: GlyphPackScript, page: number): Promise<void> {
  const family = glyphPageFontFamily(script, page);
  if (registered.has(family)) {
    registered.set(family, ++tick);
    return Promise.resolve();
  }
  const pending = inflight.get(family);
  if (pending) return pending;
  const task = loadPageFont(script, page, family)
    .then(() => {
      registered.set(family, ++tick);
      void evictOldest();
    })
    .finally(() => inflight.delete(family));
  inflight.set(family, task);
  return task;
}

/** @internal Jest. */
export function __resetGlyphPageFontsForTests(): void {
  registered.clear();
  webFaces.clear();
  inflight.clear();
  tick = 0;
}
