import { useEffect, useState } from "react";

/** Countdown cadence while a lockout runs. */
export const LOCKOUT_COUNTDOWN_TICK_MS = 1_000;

/**
 * Milliseconds left in the PIN lockout ending at `lockoutUntil` (epoch ms), ticking
 * once a second while one runs; `0` without one. Only the lock screen calls this,
 * so the countdown re-renders that screen alone — the PIN-lock context exposes
 * just `lockoutUntil` / `isLockedOut`, which change once per lockout.
 */
export function useLockoutRemainingMs(lockoutUntil: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (lockoutUntil == null) return;
    const tick = () => setNow(Date.now());
    // A new lockout starts from the current time, not the last tick's.
    tick();
    const interval = setInterval(tick, LOCKOUT_COUNTDOWN_TICK_MS);
    return () => clearInterval(interval);
  }, [lockoutUntil]);

  return lockoutUntil == null ? 0 : Math.max(0, lockoutUntil - now);
}
