import { MUSHAF_LAYOUT_IDS } from "@munib-tracker/shared/constants";
import type { MushafLayoutId, PackLayoutId } from "@munib-tracker/shared/types";

import { canDrawTajweedMushaf } from "@/lib/indopak/color-fonts";
import { isIndoPakAvailable } from "@/lib/indopak/config";

/**
 * Prints offered on this device (D80): the bundled Madani one always; the pack
 * prints once a pack is hosted; the color-tajweed print only where color glyph
 * fonts draw.
 */
export function offeredMushafLayouts(): MushafLayoutId[] {
  if (!isIndoPakAvailable()) return ["madani-15"];
  const tajweed = canDrawTajweedMushaf();
  return MUSHAF_LAYOUT_IDS.filter((id) => id !== "madani-v4-tajweed" || tajweed);
}

/** A stored / linked print id this device can open from the pack, else null. */
export function asOfferedPackLayout(value: string | null | undefined): PackLayoutId | null {
  if (!value || value === "madani-15") return null;
  return (offeredMushafLayouts().find((id) => id === value) as PackLayoutId | undefined) ?? null;
}
