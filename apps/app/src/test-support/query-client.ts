import type { QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react-native";

const isBusy = (client: QueryClient) => client.isFetching() + client.isMutating() > 0;

/**
 * Lets `client` go idle (no fetch or mutation in flight), then delivers the observer
 * notifications TanStack batches onto a `setTimeout(0)` inside `act`, so the last
 * query / mutation re-render never lands after the test ("not wrapped in act").
 * Await it at the end of the test body: from `afterEach` is too late — TanStack's
 * notify timer can fire between the test ending and the hook running.
 */
export async function settleQueries(client: QueryClient): Promise<void> {
  for (let round = 0; round < 5; round++) {
    await waitFor(() => expect(isBusy(client)).toBe(false));
    // Scheduled after TanStack's pending notify timers (FIFO), so it runs them first.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    if (!isBusy(client)) return;
  }
}
