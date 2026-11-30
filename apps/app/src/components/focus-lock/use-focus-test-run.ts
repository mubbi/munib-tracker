import { useState } from "react";

import { syncNativePlan } from "@/lib/focus-lock/controller";
import type { NativeFocusTheme } from "@/lib/focus-lock/native";
import { type FocusWindow, testWindow } from "@/lib/focus-lock/plan";

/**
 * The setup wizard's 1-minute test window (NF-3.13 step 5). Hard mode hands the
 * window to the native scheduler; if that call rejects (e.g. Screen Time not
 * authorised) the test is cleared so "Start test" re-enables, `failed` lets the
 * screen say so, and the real plan is put back (MOB-Q-24).
 */
export function useFocusTestRun(hard: boolean, theme: NativeFocusTheme) {
  const [test, setTest] = useState<FocusWindow | null>(null);
  const [failed, setFailed] = useState(false);

  const restorePlan = () => {
    if (hard) void syncNativePlan(theme).catch(() => undefined);
  };

  const start = async () => {
    const slot = testWindow(new Date());
    setFailed(false);
    setTest(slot);
    if (hard) {
      try {
        await syncNativePlan(theme, [slot]);
      } catch {
        setTest(null);
        setFailed(true);
        restorePlan();
        return;
      }
    }
    setTimeout(() => {
      setTest(null);
      restorePlan();
    }, slot.end.getTime() - slot.start.getTime());
  };

  return { test, failed, start, clear: () => setTest(null) };
}
