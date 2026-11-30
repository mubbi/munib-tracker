import { useCallback, useState } from "react";

import type { EngineId } from "@/lib/quran-companion/types";
import { quranListenerStore } from "@/stores/quran-listener-store";

/**
 * Starts the on-device listener download for `engine`, honouring the Wi-Fi-only
 * preference. On a metered network it raises `cellularConfirm` instead; the
 * caller shows the mobile-data dialog and calls `confirmCellular()` to go ahead.
 */
export function useListenerDownload(engine: EngineId, wifiOnly: boolean) {
  const [cellularConfirm, setCellularConfirm] = useState(false);

  const request = useCallback(
    async (allowCellular = false) => {
      const result = await quranListenerStore
        .getState()
        .download(engine, { wifiOnly, allowCellular });
      if (result === "needs-cellular-confirm") setCellularConfirm(true);
    },
    [engine, wifiOnly],
  );

  const confirmCellular = useCallback(() => {
    setCellularConfirm(false);
    void request(true);
  }, [request]);

  const dismissCellular = useCallback(() => setCellularConfirm(false), []);
  const cancel = useCallback(() => quranListenerStore.getState().cancel(), []);

  return { request, cancel, cellularConfirm, confirmCellular, dismissCellular };
}
