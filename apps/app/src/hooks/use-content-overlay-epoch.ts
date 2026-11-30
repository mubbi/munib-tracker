import { useSyncExternalStore } from "react";

import {
  getContentOverlaysReadyVersion,
  subscribeContentOverlays,
} from "@/lib/content-overlay-registry";

/**
 * Epoch that advances when Learn overlays for the active locale finish loading.
 * Subscribes before the first commit (`useSyncExternalStore`), so a pack that
 * lands between render and effect is not missed. Screens read it through
 * `useContentRead()` rather than directly.
 */
export function useContentOverlayEpoch(): number {
  return useSyncExternalStore(
    subscribeContentOverlays,
    getContentOverlaysReadyVersion,
    getContentOverlaysReadyVersion,
  );
}
