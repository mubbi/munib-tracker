import type { AppVersionMeta } from "@munib-tracker/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalizedSiteUrls } from "@/hooks/use-localized-site-urls";
import { performAppUpdate } from "@/lib/app/app-update-actions";

export type AppUpdateAction = {
  /** Open the store (native / TV) or reload (web). Ignored while a previous open is pending. */
  runUpdate: () => void;
  /** The store is being opened — show the button as busy so repeat presses do nothing. */
  opening: boolean;
  /** The last attempt could not open any store: tell the user instead of doing nothing. */
  failed: boolean;
};

/** Shared "Update now" behaviour for the update prompt and the Settings card. */
export function useAppUpdateAction(meta: AppVersionMeta | null, isHard: boolean): AppUpdateAction {
  const { locale } = useLocalizedSiteUrls();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  // A ref, not state: two presses in the same frame would both read `opening === false`.
  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runUpdate = useCallback(() => {
    if (!meta || inFlight.current) return;
    inFlight.current = true;
    setOpening(true);
    setFailed(false);
    void performAppUpdate(meta, { isHard, locale }).then((opened) => {
      inFlight.current = false;
      if (!mounted.current) return;
      setOpening(false);
      setFailed(!opened);
    });
  }, [meta, isHard, locale]);

  return { runUpdate, opening, failed };
}
