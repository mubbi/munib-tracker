import { useCallback, useEffectEvent, useLayoutEffect, useRef } from "react";

/**
 * A function with a stable identity that always runs the latest `handler` —
 * for callbacks handed to long-lived objects (`PanResponder.create`, native
 * subscriptions, timers, hook options) that must see current props and refs.
 *
 * Replaces the "latest value" ref written during render
 * (`handlerRef.current = handler`), which makes the React Compiler skip the
 * whole component. `useEffectEvent` alone isn't enough here: it returns a new
 * function on every render, so anything keyed on it would be rebuilt (a
 * PanResponder would lose a gesture in progress).
 *
 * Like an effect event, the returned function must not be called during render
 * (React throws); call it from handlers, effects and subscriptions.
 */
export function useStableEvent<Args extends unknown[], Result>(
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  const event = useEffectEvent(handler);
  const latest = useRef(event);
  useLayoutEffect(() => {
    latest.current = event;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
