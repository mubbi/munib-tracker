/**
 * Shared `@/providers/toast-provider` mock with stable spies:
 *
 *   jest.mock("@/providers/toast-provider", () => require("@/test-support/mocks/toast-provider").toastProviderMock);
 *   import { mockToast } from "@/test-support/mocks/toast-provider";
 *   expect(mockToast.error).toHaveBeenCalledWith("…");
 *
 * Call `jest.clearAllMocks()` (or `resetToastMock()`) in `beforeEach`.
 */
import type { ReactNode } from "react";

export const mockToast = {
  show: jest.fn(),
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
  dismiss: jest.fn(),
};

export function resetToastMock(): void {
  for (const fn of Object.values(mockToast)) fn.mockClear();
}

/**
 * Presses the action button (e.g. "Undo") of the latest `mockToast.show` toast and
 * returns what its `onPress` returned. Throws if no toast was shown or it had no action.
 * Wrap in `act` when the press updates React state.
 */
export function pressToastAction(): unknown {
  const options = mockToast.show.mock.calls.at(-1)?.[1] as
    | { action?: { onPress: () => unknown } }
    | undefined;
  if (!options?.action) throw new Error("pressToastAction: the latest toast has no action");
  return options.action.onPress();
}

export const toastProviderMock = {
  __esModule: true,
  ToastProvider: ({ children }: { children: ReactNode }) => children,
  useToast: () => mockToast,
  useOptionalToast: () => mockToast,
  /** `Sheet` hosts toasts while open — no outlet under the mock. */
  useToastOutlet: () => null,
  ToastHost: () => null,
};
