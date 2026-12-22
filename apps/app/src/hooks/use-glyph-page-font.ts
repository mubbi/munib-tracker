import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Platform } from "react-native";

import type { QcfPageFontState } from "@/hooks/use-qcf-page-font";
import { QCF_BSML_FONT_FAMILY } from "@/lib/arabic-fonts";
import {
  ensureGlyphPageFont,
  type GlyphPackScript,
  glyphPageFontFamily,
  isGlyphPageFontLoaded,
} from "@/lib/indopak/glyph-page-fonts";
import { isQcfBsmlFontLoaded, loadQcfBsmlFont } from "@/lib/qcf-font-cache";

type LoadState = { key: string; ready: boolean; failed: boolean };

const isReady = (script: GlyphPackScript, page: number, needsBsml: boolean) =>
  isGlyphPageFontLoaded(script, page) && (!needsBsml || isQcfBsmlFontLoaded());

/**
 * The page font of another Madinah print (QPC V1 / V4), with the shared V2
 * basmala font, in the shape {@link useQcfPageFont} returns. `script` null: off.
 */
export function useGlyphPageFont(
  script: GlyphPackScript | null,
  page: number,
  needsBsml = false,
): QcfPageFontState {
  const key = script ? `${script}:${page}:${needsBsml ? 1 : 0}` : "";
  const [attempt, setAttempt] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>(() => ({
    key,
    ready: script != null && isReady(script, page, needsBsml),
    failed: false,
  }));
  const current = loadState.key === key;
  const ready =
    script != null && (isReady(script, page, needsBsml) || (current && loadState.ready));
  const failed = !ready && current && loadState.failed;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` re-runs the load on retry.
  useLayoutEffect(() => {
    if (!script) return;
    if (isReady(script, page, needsBsml)) {
      setLoadState({ key, ready: true, failed: false });
      return;
    }
    setLoadState({ key, ready: false, failed: false });
    let cancelled = false;
    const loads = [ensureGlyphPageFont(script, page)];
    if (needsBsml) loads.push(loadQcfBsmlFont());
    void Promise.all(loads).then(
      () => {
        if (!cancelled) setLoadState({ key, ready: true, failed: false });
      },
      () => {
        if (!cancelled) setLoadState({ key, ready: false, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, needsBsml, page, script, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!failed || Platform.OS !== "web" || typeof window === "undefined") return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [failed, retry]);

  return {
    ready,
    failed,
    retry,
    fontFamily: script ? glyphPageFontFamily(script, page) : "",
    basmalaFontFamily: QCF_BSML_FONT_FAMILY,
  };
}
