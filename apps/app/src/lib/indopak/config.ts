/**
 * Indo-Pak mushaf pack (Qur'an text in the Indo-Pak script, its Nastaleeq face
 * and the 13 / 15 / 16-line layouts). Built from QUL downloads by
 * `scripts/build-indopak-pack.mjs` and hosted outside the app (the text and face
 * are "Sadaqa-e-Jaria", not open licenses — never bundled): docs/INDOPAK_MUSHAF.md.
 *
 * `EXPO_PUBLIC_INDOPAK_PACK_URL` is the pack folder, ideally a pinned jsDelivr
 * GitHub URL (`https://cdn.jsdelivr.net/gh/<owner>/<repo>@<tag>`) so GitHub raw
 * can serve as the mirror. Unset: the Indo-Pak options are not offered.
 */
export function indoPakPackUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_INDOPAK_PACK_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

export function isIndoPakAvailable(): boolean {
  return indoPakPackUrl() != null;
}

/** Font family the Nastaleeq face is registered under (expo-font). */
export const INDOPAK_FONT_FAMILY = "IndoPakNastaleeq";

/** Unicode pack scripts and the family each one's face is registered under. */
export const PACK_FACE_FAMILY = {
  nastaleeq: INDOPAK_FONT_FAMILY,
  "dk-indopak": "DigitalKhattIndoPak",
} as const;

export type UnicodePackScript = keyof typeof PACK_FACE_FAMILY;

export function isUnicodePackScript(script: string): script is UnicodePackScript {
  return script in PACK_FACE_FAMILY;
}
