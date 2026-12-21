"use client";

import { useEffect } from "react";

/**
 * Ask before closing / reloading the tab while this browser is driving a
 * broadcast — leaving stops the loop, and the rest then waits for the cron
 * (up to ~15 min, or forever when the cron is disabled).
 */
export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Legacy browsers need a returnValue to show the prompt.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);
}
