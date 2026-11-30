import { act, fireEvent, screen } from "@testing-library/react-native";

import { VaultUnlockSheet } from "@/components/vault/vault-unlock-sheet";
import i18n from "@/i18n";
import { VaultError } from "@/lib/vault/errors";
import {
  changeVaultPassphrase,
  resetVaultOnDevice,
  retryVaultKeyAccess,
  unlockVault,
  type VaultStatus,
} from "@/lib/vault/vault";
import { deferred } from "@/test-support/async";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/vault/vault", () => ({
  unlockVault: jest.fn(async () => undefined),
  changeVaultPassphrase: jest.fn(async () => undefined),
  resetVaultOnDevice: jest.fn(async () => undefined),
  retryVaultKeyAccess: jest.fn(),
}));
let mockStatus: VaultStatus | null = null;
jest.mock("@/lib/vault/vault-store", () => ({ useVaultStatus: () => mockStatus }));
jest.mock("@/components/confirm-dialog", () => ({
  ConfirmDialog: ({
    visible,
    title,
    onConfirm,
    onClose,
  }: {
    visible: boolean;
    title: string;
    onConfirm: () => void;
    onClose: () => void;
  }) => {
    if (!visible) return null;
    const { Pressable, Text } = require("react-native");
    return (
      <>
        <Text>{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="dialog-confirm"
          onPress={onConfirm}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="dialog-cancel"
          onPress={onClose}
        />
      </>
    );
  },
}));

/** BIP-39 test vector: 256 bits of zero entropy — a checksum-valid 24-word code. */
const VALID_CODE = `${"abandon ".repeat(23)}art`;
const PASSPHRASE = "correct horse battery";
const NEW_PASSPHRASE = "a brand new long passphrase";

const t = (key: string) => i18n.t(key);
const button = (key: string) => screen.getByRole("button", { name: t(key) });

function buildStatus(overrides: Partial<VaultStatus> = {}): VaultStatus {
  return {
    state: "locked",
    lockReason: "no-key",
    canUnlock: true,
    syncEnabled: true,
    hasKeyring: true,
    syncAvailableFromOtherDevice: false,
    heldDocs: [],
    ...overrides,
  };
}

async function renderSheet(props: { enableSync?: boolean; withOnUnlocked?: boolean } = {}) {
  const onClose = jest.fn();
  const onUnlocked = props.withOnUnlocked === false ? undefined : jest.fn();
  const view = await renderWithTheme(
    <VaultUnlockSheet
      visible
      onClose={onClose}
      enableSync={props.enableSync}
      onUnlocked={onUnlocked}
    />,
  );
  return { onClose, onUnlocked, view };
}

beforeEach(() => {
  mockStatus = null;
  jest.clearAllMocks();
});

describe("VaultUnlockSheet — passphrase", () => {
  it("asks for the passphrase and keeps Unlock disabled until one is typed", async () => {
    await renderSheet();

    expect(screen.getByText(t("vault.unlock.title"))).toBeTruthy();
    expect(screen.getByText(t("vault.unlock.body"))).toBeTruthy();
    expect(button("vault.unlock.unlock")).toBeDisabled();
    await fireEvent(screen.getByLabelText(t("vault.passphrase.label")), "submitEditing");
    expect(unlockVault).not.toHaveBeenCalled();
  });

  it("explains joining another device's sync", async () => {
    mockStatus = buildStatus();
    await renderSheet({ enableSync: true });

    expect(screen.getByText(t("vault.unlock.bodyJoin"))).toBeTruthy();
  });

  it("unlocks with the passphrase, then reports and closes", async () => {
    const { onClose, onUnlocked } = await renderSheet({ enableSync: true });

    await fireEvent.changeText(screen.getByLabelText(t("vault.passphrase.label")), PASSPHRASE);
    await fireEvent.press(button("vault.unlock.unlock"));

    expect(unlockVault).toHaveBeenCalledWith({ passphrase: PASSPHRASE }, { enableSync: true });
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes without an unlock callback", async () => {
    const { onClose } = await renderSheet({ withOnUnlocked: false });

    await fireEvent.changeText(screen.getByLabelText(t("vault.passphrase.label")), PASSPHRASE);
    await fireEvent(screen.getByLabelText(t("vault.passphrase.label")), "submitEditing");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows progress, ignores repeats and dismissal while busy, then shows the error", async () => {
    const pending = deferred<void>();
    jest.mocked(unlockVault).mockReturnValueOnce(pending.promise);
    const { onClose } = await renderSheet();
    const field = () => screen.getByLabelText(t("vault.passphrase.label"));

    await fireEvent.changeText(field(), "not the right one");
    await fireEvent(field(), "submitEditing");
    expect(screen.getByText(t("vault.unlock.working"))).toBeTruthy();

    await fireEvent(field(), "submitEditing");
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(unlockVault).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => pending.reject(new VaultError("vault-wrong-passphrase")));
    expect(screen.getByText(t("vault.errors.wrongPassphrase"))).toBeTruthy();
    expect(screen.queryByText(t("vault.unlock.working"))).toBeNull();

    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("starts over each time it opens", async () => {
    const { onClose, view } = await renderSheet();
    await fireEvent.press(button("vault.unlock.useRecoveryCode"));
    expect(screen.getByText(t("vault.unlock.recoveryBody"))).toBeTruthy();

    await view.rerender(<VaultUnlockSheet visible={false} onClose={onClose} />);
    await view.rerender(<VaultUnlockSheet visible onClose={onClose} />);

    expect(screen.getByText(t("vault.unlock.body"))).toBeTruthy();
    expect(screen.getByLabelText(t("vault.passphrase.label")).props.value).toBe("");
  });
});

describe("VaultUnlockSheet — recovery code", () => {
  const codeField = () => screen.getByLabelText(t("vault.recoveryEntry.label"));

  it("switches to the code and back, clearing the error", async () => {
    jest.mocked(unlockVault).mockRejectedValueOnce(new VaultError("vault-wrong-passphrase"));
    await renderSheet();
    await fireEvent.changeText(screen.getByLabelText(t("vault.passphrase.label")), "wrong one");
    await fireEvent.press(button("vault.unlock.unlock"));
    expect(screen.getByText(t("vault.errors.wrongPassphrase"))).toBeTruthy();

    await fireEvent.press(button("vault.unlock.useRecoveryCode"));
    expect(screen.queryByText(t("vault.errors.wrongPassphrase"))).toBeNull();
    expect(button("vault.unlock.unlock")).toBeDisabled();

    await fireEvent.press(button("vault.unlock.usePassphrase"));
    expect(screen.getByText(t("vault.unlock.body"))).toBeTruthy();
  });

  it("clears an error when switching back to the passphrase", async () => {
    jest.mocked(unlockVault).mockRejectedValueOnce(new VaultError("vault-wrong-recovery-code"));
    await renderSheet();
    await fireEvent.press(button("vault.unlock.useRecoveryCode"));
    await fireEvent.changeText(codeField(), VALID_CODE);
    await fireEvent.press(button("vault.unlock.unlock"));
    expect(screen.getByText(t("vault.errors.wrongRecoveryCode"))).toBeTruthy();

    await fireEvent.press(button("vault.unlock.usePassphrase"));

    expect(screen.queryByText(t("vault.errors.wrongRecoveryCode"))).toBeNull();
  });

  it("unlocks with a valid code, then offers a new passphrase", async () => {
    const { onClose, onUnlocked } = await renderSheet();
    await fireEvent.press(button("vault.unlock.useRecoveryCode"));
    await fireEvent.changeText(codeField(), VALID_CODE);
    await fireEvent.press(button("vault.unlock.unlock"));

    expect(unlockVault).toHaveBeenCalledWith(
      { recoveryCode: VALID_CODE },
      { enableSync: undefined },
    );
    expect(screen.getByText(t("vault.unlock.newPassphraseTitle"))).toBeTruthy();
    expect(screen.getByText(t("vault.unlock.newPassphraseBody"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("vault.unlock.forgotBoth") })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    const newField = screen.getByLabelText(t("vault.passphrase.newLabel"));
    await fireEvent.changeText(newField, NEW_PASSPHRASE);
    await fireEvent(newField, "submitEditing");
    expect(changeVaultPassphrase).not.toHaveBeenCalled();
    expect(button("vault.unlock.savePassphrase")).toBeDisabled();

    await fireEvent.changeText(
      screen.getByLabelText(t("vault.passphrase.confirmLabel")),
      NEW_PASSPHRASE,
    );
    await fireEvent.press(button("vault.unlock.savePassphrase"));

    expect(changeVaultPassphrase).toHaveBeenCalledWith(NEW_PASSPHRASE);
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("can skip choosing a new passphrase", async () => {
    const { onClose, onUnlocked } = await renderSheet();
    await fireEvent.press(button("vault.unlock.useRecoveryCode"));
    await fireEvent.changeText(codeField(), VALID_CODE);
    await fireEvent.press(button("vault.unlock.unlock"));

    await fireEvent.press(button("vault.unlock.skip"));

    expect(changeVaultPassphrase).not.toHaveBeenCalled();
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("VaultUnlockSheet — no way in", () => {
  it("offers a retry, never a reset, while the key store is locked", async () => {
    mockStatus = buildStatus({ state: "unavailable", lockReason: "key-unavailable" });
    await renderSheet();

    expect(screen.getByText(t("vault.unlock.keyUnavailable"))).toBeTruthy();
    await fireEvent.press(button("vault.unlock.tryAgain"));
    expect(retryVaultKeyAccess).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: t("vault.unlock.startFresh") })).toBeNull();
    expect(screen.queryByLabelText(t("vault.passphrase.label"))).toBeNull();
  });

  it("without a keyring, starting fresh resets the device after confirming", async () => {
    mockStatus = buildStatus({ canUnlock: false, hasKeyring: false });
    const { onClose, onUnlocked } = await renderSheet();

    expect(screen.getByText(t("vault.unlock.noKeyring"))).toBeTruthy();
    await fireEvent.press(button("vault.unlock.startFresh"));
    expect(screen.getByText(t("vault.unlock.startFreshTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "dialog-confirm" }));

    expect(resetVaultOnDevice).toHaveBeenCalledTimes(1);
    expect(onUnlocked).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("'Lost both?' asks before resetting, and can be cancelled", async () => {
    await renderSheet();

    await fireEvent.press(button("vault.unlock.forgotBoth"));
    expect(screen.getByText(t("vault.unlock.startFreshTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "dialog-cancel" }));

    expect(screen.queryByText(t("vault.unlock.startFreshTitle"))).toBeNull();
    expect(resetVaultOnDevice).not.toHaveBeenCalled();
  });
});
