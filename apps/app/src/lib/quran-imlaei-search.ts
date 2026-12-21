import { type ImlaeiText, parseTanzilText } from "@/lib/indopak/imlaei";

/**
 * The Imla'i (modern spelling) text that lets ayah search match a query typed in
 * everyday Arabic spelling (الصلاة finds ٱلصَّلَوٰةَ): Tanzil "Simple Clean",
 * bundled verbatim by `scripts/build-data/build-quran-imlaei.mjs`.
 *
 * Loaded with `import()` the first time Qur'an search builds its index, so the
 * ~0.8 MB file is its own async chunk on web and never part of the first load.
 */
type SimpleCleanAsset = { source: string; text: string };

let cached: ImlaeiText | undefined;

export async function ensureImlaeiSearchText(): Promise<ImlaeiText> {
  if (cached) return cached;
  const asset = (await import("@/assets/data/quran/imlaei/simple-clean.json"))
    .default as SimpleCleanAsset;
  cached = parseTanzilText(asset.text);
  return cached;
}
