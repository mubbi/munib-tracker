import { useState } from "react";

/**
 * `value` as it was on the render where `keys` last changed (compared with
 * `Object.is`). A render-phase latch — React's "storing information from
 * previous renders" pattern — for a memo that must read a fast-changing value
 * (the ticking clock) but recompute only when its keys change:
 *
 * ```ts
 * const dayNow = useLatched(now, [location, dayKey]);
 * const day = useMemo(() => buildDay(location, dayNow), [location, dayNow]);
 * ```
 *
 * Unlike listing the keys but reading `now` inside the memo, every input is a
 * real dependency, so the React Compiler can compile the hook.
 */
export function useLatched<T>(value: T, keys: readonly unknown[]): T {
  const [latched, setLatched] = useState({ keys, value });
  const changed =
    keys.length !== latched.keys.length || keys.some((key, i) => !Object.is(key, latched.keys[i]));
  if (changed) setLatched({ keys, value });
  return changed ? value : latched.value;
}
