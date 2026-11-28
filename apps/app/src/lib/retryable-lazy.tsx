import { type ComponentProps, type ComponentType, type LazyExoticComponent, lazy } from "react";

type Slot = { failed: boolean; renew: () => void };

/** Lazy components whose chunk failed to load since the last boundary retry. */
const slots = new Set<Slot>();

/**
 * `React.lazy` whose failed import can be retried. Plain `lazy()` caches a
 * rejected import forever, so after a chunk fails to download (web, offline)
 * "Try again" would fail instantly. The failed lazy keeps rendering its error
 * until a boundary retries — `ErrorBoundary` / `ScreenErrorBoundary` call
 * {@link resetFailedLazyComponents} first, which swaps in a fresh import.
 * (Swapping on rejection instead would re-render straight into a new request
 * and loop while offline.)
 */
// biome-ignore lint/suspicious/noExplicitAny: mirrors React.lazy's own constraint
export function retryableLazy<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): ComponentType<ComponentProps<T>> {
  let current: LazyExoticComponent<T>;
  const slot: Slot = {
    failed: false,
    renew: () => {
      slot.failed = false;
      current = lazy(() =>
        factory().catch((error: unknown) => {
          slot.failed = true;
          throw error;
        }),
      );
    },
  };
  slot.renew();
  slots.add(slot);

  // biome-ignore lint/correctness/noComponentHookFactories: called once at module scope, like React.lazy — one stable component per lazy import
  function RetryableLazy(props: ComponentProps<T>) {
    const Current = current as ComponentType<ComponentProps<T>>;
    return <Current {...props} />;
  }
  return RetryableLazy;
}

/** Re-arms every {@link retryableLazy} whose import failed. Call before re-mounting a failed subtree. */
export function resetFailedLazyComponents(): void {
  for (const slot of slots) {
    if (slot.failed) slot.renew();
  }
}
