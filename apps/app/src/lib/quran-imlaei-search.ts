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

let loading: Promise<ImlaeiText> | null = null;

/** The parsed text, loaded once (concurrent callers share it; a failed load is retried next time). */
export function ensureImlaeiSearchText(): Promise<ImlaeiText> {
  if (!loading) {
    loading = import("@/assets/data/quran/imlaei/simple-clean.json").then(
      (mod) => parseTanzilText((mod.default as SimpleCleanAsset).text),
      (error: unknown) => {
        loading = null;
        throw error;
      },
    );
  }
  return loading;
}
