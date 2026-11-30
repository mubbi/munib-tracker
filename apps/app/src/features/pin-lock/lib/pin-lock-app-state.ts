import type { AppStateStatus } from "react-native";

/**
 * Only true background counts as leaving the app. `inactive` fires for system sheets,
 * biometrics, Control Center, and in-app modals — must not trigger PIN lock.
 */
export function shouldRecordBackgroundTransition(nextState: AppStateStatus): boolean {
  return nextState === "background";
}

/**
 * MOB-SEC-9: the app-switcher snapshot is taken while the app is `inactive`
 * (iOS) or on its way to `background`, so with App Lock on the UI is covered in
 * both states. Unlike locking, `inactive` counts here: a system sheet or
 * Control Center briefly showing the cover is the price of a blank snapshot.
 */
export function shouldShowPrivacyCover(state: AppStateStatus | null | undefined): boolean {
  return state === "inactive" || state === "background";
}

/** Lock when returning to foreground after a real background stint and timeout elapsed. */
export function shouldLockOnForeground(options: {
  wasBackgrounded: boolean;
  backgroundedAt: number | null;
  lockTimeoutMs: number;
  now?: number;
}): boolean {
  const { wasBackgrounded, backgroundedAt, lockTimeoutMs, now = Date.now() } = options;
  if (!wasBackgrounded || backgroundedAt == null) return false;
  const elapsed = now - backgroundedAt;
  return lockTimeoutMs === 0 || elapsed >= lockTimeoutMs;
}
