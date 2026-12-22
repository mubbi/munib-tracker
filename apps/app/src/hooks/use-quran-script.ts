import type { Ayah } from "@munib-tracker/shared/types";
import { useCallback } from "react";

import { useImlaeiText, useIndoPakPack } from "@/hooks/use-indopak-pack";
import type { ArabicFace } from "@/lib/indopak/arabic-face";
import { INDOPAK_FONT_FAMILY } from "@/lib/indopak/config";
import { indoPakAyahText } from "@/lib/indopak/layout";
import { useQuranPrefs } from "@/stores/quran-store";

/** Nastaleeq needs more line room than the Naskh faces (stacked letters, tall marks). */
const INDOPAK_LINE_HEIGHT_RATIO = 2.3;
const INDOPAK_FACE: ArabicFace = {
  fontFamily: INDOPAK_FONT_FAMILY,
  lineHeightRatio: INDOPAK_LINE_HEIGHT_RATIO,
};

export type QuranScriptState = {
  /** The ayahs with their Arabic in the chosen script (unchanged for Uthmani). */
  apply: (ayahs: Ayah[]) => Ayah[];
  /** Face for `ArabicFaceOverride` — null except for Indo-Pak once its face is ready. */
  face: ArabicFace | null;
  /** A downloaded script was chosen but its text / face is still downloading. */
  loading: boolean;
  failed: boolean;
  retry: () => void;
};

/**
 * The reader's Arabic script (Settings › Qur'an › Script).
 * - Indo-Pak swaps each ayah's text for the pack's Indo-Pak text and the face for
 *   its Nastaleeq — both at once, only when both have arrived, so a page never
 *   mixes scripts.
 * - Imla'i swaps the text for Tanzil Simple (modern spelling) in the app's face.
 * - `enabled` false (tajweed / word-by-word, which are Uthmani datasets) keeps Uthmani.
 */
export function useQuranScript(enabled = true): QuranScriptState {
  const prefs = useQuranPrefs();
  const script = enabled ? (prefs.arabicScript ?? "uthmani") : "uthmani";
  const pack = useIndoPakPack(null, script === "indopak");
  const imlaei = useImlaeiText(script === "imlaei");
  const indoPakText = script === "indopak" && pack.fontReady ? pack.text : undefined;
  const imlaeiText = script === "imlaei" ? imlaei.text : undefined;
  const apply = useCallback(
    (ayahs: Ayah[]) => {
      if (indoPakText) {
        return ayahs.map((ayah) => {
          const arabic = indoPakAyahText(indoPakText, ayah.surah, ayah.ayah);
          return arabic ? { ...ayah, arabic } : ayah;
        });
      }
      if (imlaeiText) {
        return ayahs.map((ayah) => {
          const arabic = imlaeiText.get(`${ayah.surah}:${ayah.ayah}`);
          return arabic ? { ...ayah, arabic } : ayah;
        });
      }
      return ayahs;
    },
    [indoPakText, imlaeiText],
  );
  if (script === "imlaei") {
    return {
      apply,
      face: null,
      loading: imlaei.loading,
      failed: imlaei.failed,
      retry: imlaei.retry,
    };
  }
  const wantIndoPak = script === "indopak";
  return {
    apply,
    face: indoPakText ? INDOPAK_FACE : null,
    loading: wantIndoPak && pack.available && !indoPakText && !pack.failed,
    failed: wantIndoPak && pack.failed,
    retry: pack.retry,
  };
}
