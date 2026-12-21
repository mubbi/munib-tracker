import * as Font from "expo-font";
import { Platform } from "react-native";

import { tajweedFontFormat } from "@/lib/indopak/color-fonts";
import { loadIndoPakManifest, packBaseUrl, type QpcV4FontFormat } from "@/lib/indopak/pack";
import { packFontUri } from "@/lib/indopak/pack-store";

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

const registered = new Map<string, number>();
const inflight = new Map<string, Promise<void>>();
let tick = 0;

async function pageFontUri(script: GlyphPackScript, page: number): Promise<string> {
  if (script === "qpc-v1") {
    return packFontUri(QPC_V1_FONT_BASE, `QCF_P${String(page).padStart(3, "0")}.TTF`);
  }
  const manifest = await loadIndoPakManifest();
  const hosted = manifest.files.qpcV4Fonts ?? {};
  const format = tajweedFontFormat(Object.keys(hosted) as QpcV4FontFormat[]);
  const dir = format ? hosted[format]?.dir : undefined;
  if (!dir) throw new Error("No color-tajweed page font this device can draw is hosted");
  return packFontUri(packBaseUrl(), `${dir}/p${page}.ttf`);
}

async function register(family: string, uri: string): Promise<void> {
  // Web: FontFace rejects bytes it can't use, so a page is never marked ready with empty boxes.
  if (Platform.OS === "web" && typeof FontFace !== "undefined" && typeof document !== "undefined") {
    const face = new FontFace(family, `url("${uri}")`);
    document.fonts.add(await face.load());
    return;
  }
  await Font.loadAsync({ [family]: uri });
}

async function evictOldest(): Promise<void> {
  while (registered.size > RUNTIME_MAX) {
    const [oldest] = [...registered.entries()].sort((a, b) => a[1] - b[1]);
    if (!oldest) return;
    registered.delete(oldest[0]);
    await Font.unloadAsync(oldest[0]).catch(() => undefined);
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
  const task = pageFontUri(script, page)
    .then((uri) => register(family, uri))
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
  inflight.clear();
  tick = 0;
}
