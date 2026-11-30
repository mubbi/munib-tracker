import { act, fireEvent, screen } from "@testing-library/react-native";

import {
  VaultCredentialsRows,
  VaultLockJournalsRow,
  VaultSyncRow,
} from "@/components/settings/editors/vault-editors";
import { VaultError } from "@/lib/vault/errors";
import type { VaultStatus } from "@/lib/vault/vault";
import {
  changeVaultPassphrase,
  disableVaultSync,
  regenerateVaultRecoveryCode,
  verifyVaultPassphrase,
} from "@/lib/vault/vault";
import { deferred } from "@/test-support/async";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

const mockState: {
  status: VaultStatus | null;
  lockJournals: boolean;
  pin: { isPinEnabled: boolean; hasStoredPin: boolean };
} = {
  status: null,
  lockJournals: false,
  pin: { isPinEnabled: true, hasStoredPin: true },
};
const mockSetLockJournals = jest.fn(async (_value: boolean) => undefined);

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/features/pin-lock", () => ({ usePinLock: () => mockState.pin }));
jest.mock("@/lib/vault/vault-lock", () => ({
  useVaultLockJournals: () => mockState.lockJournals,
  useVaultLockActions: () => ({ setLockJournals: mockSetLockJournals }),
}));
jest.mock("@/lib/vault/vault-store", () => ({ useVaultStatus: () => mockState.status }));
jest.mock("@/lib/vault/vault", () => ({
  changeVaultPassphrase: jest.fn(async () => undefined),
  disableVaultSync: jest.fn(async () => undefined),
  regenerateVaultRecoveryCode: jest.fn(async () => ({ recoveryWords: ["alpha", "beta"] })),
  verifyVaultPassphrase: jest.fn(async () => true),
}));
jest.mock("@/components/vault/vault-sync-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    VaultSyncSheet: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
      visible ? (
        <View>
          <Text>sync-sheet</Text>
          <Pressable testID="sync-sheet-close" onPress={onClose} />
        </View>
      ) : null,
  };
});
jest.mock("@/components/vault/vault-unlock-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    VaultUnlockSheet: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
      visible ? (
        <View>
          <Text>unlock-sheet</Text>
          <Pressable testID="unlock-sheet-close" onPress={onClose} />
        </View>
      ) : null,
  };
});
jest.mock("@/components/vault/passphrase-field", () => {
  const { TextInput } = require("react-native");
  return {
    PassphraseField: (props: {
      label: string;
      value: string;
      onChangeText: (v: string) => void;
    }) => (
      <TextInput
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChangeText}
      />
    ),
  };
});
jest.mock("@/components/vault/new-passphrase-fields", () => {
  const { TextInput, View } = require("react-native");
  return {
    ...jest.requireActual("@/components/vault/new-passphrase-fields"),
    NewPassphraseFields: (props: {
      value: string;
      onChangeText: (v: string) => void;
      confirm: string;
      onChangeConfirm: (v: string) => void;
    }) => (
      <View>
        <TextInput accessibilityLabel="new" value={props.value} onChangeText={props.onChangeText} />
        <TextInput
          accessibilityLabel="confirm"
          value={props.confirm}
          onChangeText={props.onChangeConfirm}
        />
      </View>
    ),
  };
});
jest.mock("@/components/vault/recovery-code-display", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    RecoveryCodeDisplay: (props: {
      words: string[];
      dismissBlocked: boolean;
      onConfirmed: () => void;
    }) => (
      <View>
        <Text>{`words:${props.words.join(" ")}`}</Text>
        {props.dismissBlocked ? <Text>save-reminder</Text> : null}
        <Pressable testID="recovery-done" onPress={props.onConfirmed} />
      </View>
    ),
  };
});

const status = (overrides: Partial<VaultStatus> = {}): VaultStatus => ({
  state: "ready",
  lockReason: null,
  canUnlock: true,
  syncEnabled: false,
  hasKeyring: true,
  syncAvailableFromOtherDevice: false,
  heldDocs: [],
  ...overrides,
});

const NEW_PASSPHRASE = "a much longer passphrase";

beforeEach(() => {
  mockState.status = status();
  mockState.lockJournals = false;
  mockState.pin = { isPinEnabled: true, hasStoredPin: true };
  mockSetLockJournals.mockClear();
  resetAuthMock();
  resetToastMock();
  jest.mocked(verifyVaultPassphrase).mockReset().mockResolvedValue(true);
  jest.mocked(changeVaultPassphrase).mockReset().mockResolvedValue(undefined);
  jest.mocked(disableVaultSync).mockReset().mockResolvedValue(undefined);
  jest
    .mocked(regenerateVaultRecoveryCode)
    .mockReset()
    .mockResolvedValue({ recoveryWords: ["alpha", "beta"] } as Awaited<
      ReturnType<typeof regenerateVaultRecoveryCode>
    >);
});

describe("VaultLockJournalsRow", () => {
  const onPlatform = usePlatformSwitch();
  const toggle = () => screen.getByRole("switch", { name: "Lock private journals" });

  it("toggles the lock once an app PIN is set", async () => {
    mockState.lockJournals = true;
    await renderWithTheme(<VaultLockJournalsRow />);

    expect(toggle().props.accessibilityState).toMatchObject({ checked: true, disabled: false });
    expect(toggle().props.accessibilityHint).toMatch(/^Ask for your app PIN/);
    expect(screen.getByTestId("this-device-badge")).toBeTruthy();
    await fireEvent.press(toggle());
    expect(mockSetLockJournals).toHaveBeenCalledWith(false);
  });

  it.each([
    ["App lock is off", { isPinEnabled: false, hasStoredPin: true }],
    ["no PIN is stored", { isPinEnabled: true, hasStoredPin: false }],
  ])("is disabled while %s", async (_name, pin) => {
    mockState.pin = pin;
    mockState.lockJournals = true;
    await renderWithTheme(<VaultLockJournalsRow />);

    expect(toggle().props.accessibilityState).toMatchObject({ checked: false, disabled: true });
    expect(toggle().props.accessibilityHint).toBe("Set up App lock first");
  });

  it("is disabled on web", async () => {
    onPlatform({ OS: "web" });
    await renderWithTheme(<VaultLockJournalsRow />);
    expect(toggle().props.accessibilityState).toMatchObject({ disabled: true });
  });
});

describe("VaultSyncRow", () => {
  const onPlatform = usePlatformSwitch();
  const syncRow = (value: "On" | "Off") =>
    screen.getByRole("button", { name: `Encrypted sync, ${value}` });

  it("renders nothing on TV", async () => {
    onPlatform({ isTV: true });
    setMockAuth({ isAuthenticated: true, isGuest: false });
    await renderWithTheme(<VaultSyncRow />);
    expect(screen.queryByText("Encrypted sync")).toBeNull();
  });

  it("renders nothing for a guest with an open vault", async () => {
    await renderWithTheme(<VaultSyncRow />);
    expect(screen.queryByText("Encrypted sync")).toBeNull();
    expect(screen.queryByText("Unlock private journals")).toBeNull();
  });

  it("renders nothing when secure storage is unavailable", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = status({ state: "unavailable" });
    await renderWithTheme(<VaultSyncRow />);
    expect(screen.queryByText("Encrypted sync")).toBeNull();
  });

  it("offers Unlock for a locked vault, even to a guest", async () => {
    mockState.status = status({ state: "locked" });
    await renderWithTheme(<VaultSyncRow />);

    await fireEvent.press(screen.getByRole("button", { name: "Unlock private journals" }));
    expect(screen.getByText("unlock-sheet")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("unlock-sheet-close"));
    expect(screen.queryByText("unlock-sheet")).toBeNull();
  });

  it("opens the opt-in sheet while sync is off (also before the status loads)", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = null;
    await renderWithTheme(<VaultSyncRow />);

    expect(screen.getByText(/Your passphrase locks them/)).toBeTruthy();
    await fireEvent.press(syncRow("Off"));
    expect(screen.getByText("sync-sheet")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sync-sheet-close"));
    expect(screen.queryByText("sync-sheet")).toBeNull();
  });

  it("explains a paused sync and turns it off", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = status({ syncEnabled: true, heldDocs: ["muhasabah"] });
    await renderWithTheme(<VaultSyncRow />);

    expect(screen.getByText(/Encrypted sync is paused/)).toBeTruthy();
    await fireEvent.press(syncRow("On"));
    await fireEvent.press(screen.getByRole("button", { name: "Turn off encrypted sync" }));

    expect(disableVaultSync).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith("Encrypted sync turned off");
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("shows the how-it-works line while sync is on with nothing held", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = status({ syncEnabled: true });
    await renderWithTheme(<VaultSyncRow />);
    expect(screen.getByText(/Your passphrase locks them/)).toBeTruthy();
  });

  it("reports a failure to turn sync off", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = status({ syncEnabled: true });
    jest.mocked(disableVaultSync).mockRejectedValue(new VaultError("vault-corrupt"));
    await renderWithTheme(<VaultSyncRow />);

    await fireEvent.press(syncRow("On"));
    await fireEvent.press(screen.getByRole("button", { name: "Turn off encrypted sync" }));
    expect(mockToast.error).toHaveBeenCalledWith("This data looks damaged and couldn't be opened.");
  });

  it("keeps sync on when the turn-off sheet is cancelled", async () => {
    setMockAuth({ isAuthenticated: true, isGuest: false });
    mockState.status = status({ syncEnabled: true });
    await renderWithTheme(<VaultSyncRow />);

    await fireEvent.press(syncRow("On"));
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("sheet")).toBeNull();

    await fireEvent.press(syncRow("On"));
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(disableVaultSync).not.toHaveBeenCalled();
  });
});

describe("VaultCredentialsRows", () => {
  const onPlatform = usePlatformSwitch();
  const save = () => screen.getByRole("button", { name: "Save passphrase" });

  async function openChangePassphrase() {
    await renderWithTheme(<VaultCredentialsRows />);
    await fireEvent.press(screen.getByRole("button", { name: "Change passphrase" }));
  }

  async function fillPassphrases(current: string) {
    await fireEvent.changeText(screen.getByLabelText("Passphrase"), current);
    await fireEvent.changeText(screen.getByLabelText("new"), NEW_PASSPHRASE);
    await fireEvent.changeText(screen.getByLabelText("confirm"), NEW_PASSPHRASE);
  }

  it.each([
    ["without a keyring", () => status({ hasKeyring: false })],
    ["while locked", () => status({ state: "locked" })],
    ["before the status loads", () => null],
  ])("renders nothing %s", async (_name, make) => {
    mockState.status = make();
    await renderWithTheme(<VaultCredentialsRows />);
    expect(screen.queryByText("Change passphrase")).toBeNull();
  });

  it("renders nothing on TV", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(<VaultCredentialsRows />);
    expect(screen.queryByText("Change passphrase")).toBeNull();
  });

  it("changes the passphrase after checking the current one", async () => {
    await openChangePassphrase();
    expect(save().props.accessibilityState).toMatchObject({ disabled: true });

    await fillPassphrases("old passphrase");
    expect(save().props.accessibilityState).not.toMatchObject({ disabled: true });
    await fireEvent.press(save());

    expect(verifyVaultPassphrase).toHaveBeenCalledWith("old passphrase");
    expect(changeVaultPassphrase).toHaveBeenCalledWith(NEW_PASSPHRASE);
    expect(mockToast.success).toHaveBeenCalledWith("Passphrase changed");
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("rejects a wrong current passphrase and keeps the sheet open", async () => {
    jest.mocked(verifyVaultPassphrase).mockResolvedValue(false);
    await openChangePassphrase();
    await fillPassphrases("wrong one");
    await fireEvent.press(save());

    expect(screen.getByText("That passphrase isn't right. Try again.")).toBeTruthy();
    expect(changeVaultPassphrase).not.toHaveBeenCalled();
    expect(screen.getByTestId("sheet")).toBeTruthy();
  });

  it("shows a vault error from the change", async () => {
    jest.mocked(changeVaultPassphrase).mockRejectedValue(new Error("keychain"));
    await openChangePassphrase();
    await fillPassphrases("old passphrase");
    await fireEvent.press(save());

    expect(
      screen.getByText("Secure storage isn't available on this device right now."),
    ).toBeTruthy();
  });

  it("clears the form when the sheet is closed", async () => {
    await openChangePassphrase();
    await fireEvent.changeText(screen.getByLabelText("Passphrase"), "typed");
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.queryByTestId("sheet")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Change passphrase" }));
    expect(screen.getByLabelText("Passphrase").props.value).toBe("");
  });

  it("shows a new recovery code that only Done can dismiss", async () => {
    await renderWithTheme(<VaultCredentialsRows />);
    await fireEvent.press(screen.getByRole("button", { name: /^New recovery code/ }));
    // Row subtitle + the sheet's explainer.
    expect(screen.getAllByText("Your old recovery code will stop working")).toHaveLength(2);

    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("words:alpha beta")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.getByText("save-reminder")).toBeTruthy();
    expect(screen.getByTestId("sheet")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("recovery-done"));
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("shows an error when a new recovery code can't be made", async () => {
    jest.mocked(regenerateVaultRecoveryCode).mockRejectedValue(new VaultError("vault-locked"));
    await renderWithTheme(<VaultCredentialsRows />);
    await fireEvent.press(screen.getByRole("button", { name: /^New recovery code/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText(/^Your private journals are locked on this device\./)).toBeTruthy();
    expect(screen.queryByText(/^words:/)).toBeNull();
  });

  it("ignores close requests while a recovery code is being made", async () => {
    const pending = deferred<Awaited<ReturnType<typeof regenerateVaultRecoveryCode>>>();
    jest.mocked(regenerateVaultRecoveryCode).mockReturnValue(pending.promise);
    await renderWithTheme(<VaultCredentialsRows />);
    await fireEvent.press(screen.getByRole("button", { name: /^New recovery code/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(screen.getByTestId("sheet")).toBeTruthy();

    await act(async () => {
      pending.resolve({ recoveryWords: ["gamma"] } as Awaited<
        ReturnType<typeof regenerateVaultRecoveryCode>
      >);
      await pending.promise;
    });
    expect(screen.getByText("words:gamma")).toBeTruthy();
  });
});
