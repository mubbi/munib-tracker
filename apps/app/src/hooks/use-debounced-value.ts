import { useEffect, useState } from "react";

/**
 * `value`, updated only after it has stopped changing for `delayMs`. Seeds with
 * the first value (no delay on mount), so a deep-linked query searches at once.
 * Use it to keep per-keystroke work (search, filtering) off the typing path.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (Object.is(value, debounced)) return;
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, debounced, delayMs]);

  return debounced;
}
