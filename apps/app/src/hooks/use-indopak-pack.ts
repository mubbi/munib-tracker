import type { PackLayout, PackLayoutId, PackScriptId, PackText } from "@munib-tracker/shared/types";
import { skipToken, useQuery } from "@tanstack/react-query";

import {
  isIndoPakAvailable,
  isUnicodePackScript,
  type UnicodePackScript,
} from "@/lib/indopak/config";
import type { ImlaeiText } from "@/lib/indopak/imlaei";
import { ensurePackFace, loadImlaeiText, loadPackLayout, loadPackText } from "@/lib/indopak/pack";

/** Pack files are immutable per pack URL: fetch once, keep for the session, read the device first. */
const PACK_QUERY = {
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  networkMode: "offlineFirst" as const,
  refetchOnMount: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: 1,
};

export type IndoPakPackState = {
  /** False in builds without a hosted pack (`EXPO_PUBLIC_INDOPAK_PACK_URL` unset). */
  available: boolean;
  /** The script the text is in: the layout's, or Nastaleeq for the ayah view. */
  script: PackScriptId | null;
  text: PackText | undefined;
  layout: PackLayout | undefined;
  /**
   * A Unicode script's face is registered (glyph prints load a font per page in
   * their renderer, so this is true for them once the script is known).
   */
  fontReady: boolean;
  /** Something asked for is still downloading. */
  loading: boolean;
  /** Every source failed for something asked for — offer {@link IndoPakPackState.retry}. */
  failed: boolean;
  retry: () => void;
};

/**
 * A pack print (layout + its script's text + face), or with `layoutId` null the
 * Indo-Pak Nastaleeq text + face for the ayah view — downloaded on first use and
 * read from the device afterwards. Off (`enabled` false, or no pack in this
 * build): nothing is fetched.
 */
export function useIndoPakPack(layoutId: PackLayoutId | null, enabled = true): IndoPakPackState {
  const available = isIndoPakAvailable();
  const on = available && enabled;
  const layout = useQuery({
    queryKey: ["indopak", "layout", layoutId],
    // skipToken (not `enabled`): the loader is typed to run only with an id.
    queryFn: on && layoutId != null ? () => loadPackLayout(layoutId) : skipToken,
    ...PACK_QUERY,
  });
  const script: PackScriptId | null =
    layoutId == null ? "nastaleeq" : (layout.data?.script ?? null);
  const text = useQuery({
    queryKey: ["indopak", "text", script],
    queryFn: on && script != null ? () => loadPackText(script) : skipToken,
    ...PACK_QUERY,
  });
  const faceScript: UnicodePackScript | null =
    script != null && isUnicodePackScript(script) ? script : null;
  const face = useQuery({
    queryKey: ["indopak", "face", faceScript],
    queryFn:
      on && faceScript != null
        ? async () => {
            await ensurePackFace(faceScript);
            return true;
          }
        : skipToken,
    ...PACK_QUERY,
  });
  const wanted = [
    ...(layoutId != null ? [layout] : []),
    ...(script != null ? [text] : []),
    ...(faceScript != null ? [face] : []),
  ];
  return {
    available,
    script,
    text: text.data,
    layout: layout.data,
    fontReady: faceScript != null ? face.data === true : script != null,
    loading: on && wanted.some((query) => query.isPending && query.fetchStatus !== "idle"),
    failed: on && wanted.some((query) => query.isError),
    retry: () => {
      for (const query of wanted) {
        if (query.isError) void query.refetch();
      }
    },
  };
}

export type ImlaeiTextState = {
  text: ImlaeiText | undefined;
  loading: boolean;
  failed: boolean;
  retry: () => void;
};

/**
 * The Imla'i (Tanzil Simple) text from the same hosted pack: no extra face, it is
 * drawn in the app's Arabic font. Off: nothing is fetched.
 */
export function useImlaeiText(enabled: boolean): ImlaeiTextState {
  const on = isIndoPakAvailable() && enabled;
  const query = useQuery({
    queryKey: ["indopak", "imlaei"],
    queryFn: loadImlaeiText,
    enabled: on,
    ...PACK_QUERY,
  });
  return {
    text: query.data,
    loading: on && query.isPending && query.fetchStatus !== "idle",
    failed: on && query.isError,
    retry: () => {
      if (query.isError) void query.refetch();
    },
  };
}
