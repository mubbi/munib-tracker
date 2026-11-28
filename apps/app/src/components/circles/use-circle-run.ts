import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { requestFailureMessage } from "@/lib/request-error";
import { useToast } from "@/providers/toast-provider";

/**
 * `run(fn, okKey?)` for circles actions: success toast (when `okKey` is given),
 * or a failure toast matched to the cause (needs internet / server / generic).
 * Never throws.
 */
export function useCircleRun(): (fn: () => Promise<unknown>, okKey?: string) => Promise<void> {
  const { t } = useTranslation();
  const toast = useToast();
  return useCallback(
    async (fn, okKey) => {
      try {
        await fn();
        if (okKey) toast.success(t(okKey));
      } catch (error) {
        toast.error(requestFailureMessage(t, error, { fallback: t("uiFeedback.actionFailed") }));
      }
    },
    [t, toast],
  );
}
