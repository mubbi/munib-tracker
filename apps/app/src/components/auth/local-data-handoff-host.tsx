import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { usePinLock } from "@/features/pin-lock";
import { attempt } from "@/lib/attempt";
import { useAuth } from "@/providers/auth-provider";
import { useInAppNotifications } from "@/providers/in-app-notifications-provider";
import { useToast } from "@/providers/toast-provider";

/**
 * D47 device handoff (amended 2026-11-30): after a different account signed in
 * and the previous account's data was erased (`useAuth().localDataReplaced`),
 * finish what "Reset app data" does after its wipe — drop the in-memory PIN
 * lock and inbox state — then tell the person once. No dialog: the sign-in
 * already happened, this only explains why the device's old data is gone.
 */
export function LocalDataHandoffHost() {
  const { t } = useTranslation();
  const toast = useToast();
  const { localDataReplaced, acknowledgeLocalDataReplaced } = useAuth();
  const { factoryResetPinLock } = usePinLock();
  const { clearAll } = useInAppNotifications();
  const running = useRef(false);

  useEffect(() => {
    if (!localDataReplaced || running.current) return;
    running.current = true;
    void (async () => {
      const result = await attempt(async () => {
        // Storage was already cleared by the wipe; these reset the providers.
        await factoryResetPinLock().catch(() => {});
        await clearAll().catch(() => {});
        toast.show(t("profile.handoffTitle"), {
          type: "info",
          subtitle: t("profile.handoffBody"),
        });
        await acknowledgeLocalDataReplaced();
      });
      running.current = false;
      if (!result.ok) throw result.error;
    })();
  }, [localDataReplaced, acknowledgeLocalDataReplaced, factoryResetPinLock, clearAll, toast, t]);

  return null;
}
