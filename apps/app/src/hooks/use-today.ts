import { getLocalDateString } from "@munib-tracker/shared/utils";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import { WEB_HYDRATION_ANCHOR } from "@/hooks/use-now";

/**
 * Local calendar day (`YYYY-MM-DD`) that rolls over at midnight and when the
 * app returns to the foreground. One shared minute check serves every
 * subscriber, and a screen only re-renders when the day actually changes.
 *
 * Use this instead of a bare `getLocalDateString()` in render: the React
 * Compiler caches a zero-argument call for the component's lifetime, so the
 * date would freeze at mount (enforced by `memo-deps-guard.test.ts`).
 *
 * Web static export: hydration renders the fixed `WEB_HYDRATION_ANCHOR` day
 * (matching the SSG HTML) and React re-renders with the real day right after.
 */
export function useToday(): string {
  return useSyncExternalStore(subscribeToday, readToday, readHydrationToday);
}

const listeners = new Set<() => void>();
let lastNotified = "";
let stopTicking: (() => void) | null = null;

function readToday(): string {
  return getLocalDateString();
}

function readHydrationToday(): string {
  return Platform.OS === "web" ? getLocalDateString(WEB_HYDRATION_ANCHOR) : getLocalDateString();
}

/** Notifies subscribers when the local day differs from the last one they saw. */
function checkDay(): void {
  const today = readToday();
  if (today === lastNotified) return;
  lastNotified = today;
  for (const listener of listeners) listener();
}

function startTicking(): () => void {
  const interval = setInterval(checkDay, 60_000);
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") checkDay();
  });
  return () => {
    clearInterval(interval);
    appState.remove();
  };
}

function subscribeToday(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopTicking) {
    lastNotified = readToday();
    stopTicking = startTicking();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopTicking) {
      stopTicking();
      stopTicking = null;
    }
  };
}
