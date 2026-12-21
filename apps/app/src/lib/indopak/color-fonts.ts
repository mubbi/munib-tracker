import { Platform } from "react-native";

import type { QpcV4FontFormat } from "@/lib/indopak/pack";

/**
 * Color glyph formats this device draws (D80: the color-tajweed print is only
 * offered where at least one works; elsewhere the reader keeps the plain V2 print).
 *
 * - iOS: CoreText draws OpenType-SVG color fonts, not COLRv1.
 * - Android: COLRv1 from Android 13 (API 33, when the system's color emoji moved
 *   to COLRv1); older releases would draw the glyphs without their colors.
 * - Web: whatever the browser reports (Chromium and Firefox: COLRv1; Safari: OpenType-SVG).
 *
 * Needs device QA: docs/INDOPAK_MUSHAF.md lists what to check.
 */
export function deviceColorFontFormats(): QpcV4FontFormat[] {
  if (Platform.OS === "ios") return ["ot-svg"];
  if (Platform.OS === "android") return Number(Platform.Version) >= 33 ? ["colrv1"] : [];
  if (Platform.OS === "web") {
    const supports = (query: string) =>
      typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports(query);
    const formats: QpcV4FontFormat[] = [];
    if (supports("font-tech(color-COLRv1)")) formats.push("colrv1");
    if (supports("font-tech(color-SVG)")) formats.push("ot-svg");
    return formats;
  }
  return [];
}

/** Whether the color-tajweed print can be offered on this device. */
export function canDrawTajweedMushaf(): boolean {
  return deviceColorFontFormats().length > 0;
}

/** The hosted format to fetch here, or null when none of them draws on this device. */
export function tajweedFontFormat(hosted: readonly QpcV4FontFormat[]): QpcV4FontFormat | null {
  return deviceColorFontFormats().find((format) => hosted.includes(format)) ?? null;
}
