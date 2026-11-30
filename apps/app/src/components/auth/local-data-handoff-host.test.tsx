import { render, waitFor } from "@testing-library/react-native";

import { LocalDataHandoffHost } from "@/components/auth/local-data-handoff-host";
import { mockToast } from "@/test-support/mocks/toast-provider";

const mockAuth = {
  localDataReplaced: false,
  acknowledgeLocalDataReplaced: jest.fn(async () => undefined),
};
const mockFactoryReset = jest.fn(async () => undefined);
const mockClearInbox = jest.fn(async () => undefined);

jest.mock("@/providers/auth-provider", () => ({ useAuth: () => mockAuth }));
jest.mock("@/features/pin-lock", () => ({
  usePinLock: () => ({ factoryResetPinLock: mockFactoryReset }),
}));
jest.mock("@/providers/in-app-notifications-provider", () => ({
  useInAppNotifications: () => ({ clearAll: mockClearInbox }),
}));
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.localDataReplaced = false;
});

describe("LocalDataHandoffHost", () => {
  it("does nothing when no handoff happened", async () => {
    await render(<LocalDataHandoffHost />);
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(mockFactoryReset).not.toHaveBeenCalled();
  });

  it("resets the PIN lock and inbox, tells the person once, then acknowledges", async () => {
    mockAuth.localDataReplaced = true;
    await render(<LocalDataHandoffHost />);

    await waitFor(() => expect(mockAuth.acknowledgeLocalDataReplaced).toHaveBeenCalledTimes(1));
    expect(mockFactoryReset).toHaveBeenCalledTimes(1);
    expect(mockClearInbox).toHaveBeenCalledTimes(1);
    expect(mockToast.show).toHaveBeenCalledWith("Started fresh for this account", {
      type: "info",
      subtitle:
        "This device held another account's data, so it was removed. Your own synced data is loading.",
    });
  });
});
