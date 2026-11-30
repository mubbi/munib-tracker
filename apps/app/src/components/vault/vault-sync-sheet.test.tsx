import { act, fireEvent, screen } from "@testing-library/react-native";

import { VaultSyncSheet } from "@/components/vault/vault-sync-sheet";
import i18n from "@/i18n";
import { VaultError } from "@/lib/vault/errors";
import { resumeVaultSync, setUpVaultSync, type VaultStatus } from "@/lib/vault/vault";
import { deferred } from "@/test-support/async";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/vault/vault", () => ({
  setUpVaultSync: jest.fn(),
  resumeVaultSync: jest.fn(async () => undefined),
  unlockVault: jest.fn(async () => undefined),
  changeVaultPassphrase: jest.fn(async () => undefined),
  resetVaultOnDevice: jest.fn(async () => undefined),
  retryVaultKeyAccess: jest.fn(),
}));
let mockStatus: VaultStatus | null = null;
jest.mock("@/lib/vault/vault-store", () => ({ useVaultStatus: () => mockStatus }));

const PASSPHRASE = "correct horse battery";
const WORDS = Array.from({ length: 24 }, (_, i) => `word${i + 1}`);

const t = (key: string) => i18n.t(key);
const button = (key: string) => screen.getByRole("button", { name: t(key) });
const passphraseField = () => screen.getByLabelText(t("vault.passphrase.label"));

function buildStatus(overrides: Partial<VaultStatus> = {}): VaultStatus {
  return {
    state: "ready",
    lockReason: null,
    canUnlock: true,
    syncEnabled: false,
    hasKeyring: false,
    syncAvailableFromOtherDevice: false,
    heldDocs: [],
    ...overrides,
  };
}

async function renderSheet({ withOnEnabled = true } = {}) {
  const onClose = jest.fn();
  const onEnabled = withOnEnabled ? jest.fn() : undefined;
  const view = await renderWithTheme(
    <VaultSyncSheet visible onClose={onClose} onEnabled={onEnabled} />,
  );
  return { onClose, onEnabled, view };
}

async function fillPassphrase(confirm = PASSPHRASE) {
  await fireEvent.press(button("vault.sync.continue"));
  await fireEvent.changeText(passphraseField(), PASSPHRASE);
  await fireEvent.changeText(screen.getByLabelText(t("vault.passphrase.confirmLabel")), confirm);
}

beforeEach(() => {
  mockStatus = null;
  jest.clearAllMocks();
  jest
    .mocked(setUpVaultSync)
    .mockResolvedValue({ recoveryWords: WORDS } as Awaited<ReturnType<typeof setUpVaultSync>>);
});

describe("VaultSyncSheet", () => {
  const onPlatform = usePlatformSwitch();

  it("renders nothing on TV", async () => {
    onPlatform({ isTV: true });
    await renderSheet();

    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it.each([
    ["another device already synced", { syncAvailableFromOtherDevice: true }],
    ["the vault is locked", { state: "locked" as const, lockReason: "no-key" as const }],
  ])("asks for the existing passphrase when %s", async (_label, overrides) => {
    mockStatus = buildStatus({ hasKeyring: true, ...overrides });
    await renderSheet();

    expect(screen.getByText(t("vault.unlock.title"))).toBeTruthy();
    expect(screen.getByText(t("vault.unlock.bodyJoin"))).toBeTruthy();
    expect(screen.queryByText(t("vault.sync.warningBody"))).toBeNull();
  });

  it("explains sync and can be dismissed with Not now", async () => {
    const { onClose, onEnabled } = await renderSheet();

    expect(screen.getByText(t("vault.sync.warningBody"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("vault.sync.resume") })).toBeNull();
    await fireEvent.press(button("vault.sync.notNow"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEnabled).not.toHaveBeenCalled();
  });

  it("closes from the intro without turning sync on", async () => {
    const { onClose, onEnabled } = await renderSheet();

    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEnabled).not.toHaveBeenCalled();
  });

  it("resumes sync with the existing keyring", async () => {
    mockStatus = buildStatus({ hasKeyring: true, syncEnabled: false });
    const { onClose, onEnabled } = await renderSheet();

    expect(screen.queryByRole("button", { name: t("vault.sync.continue") })).toBeNull();
    await fireEvent.press(button("vault.sync.resume"));

    expect(resumeVaultSync).toHaveBeenCalledTimes(1);
    expect(onEnabled).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("resumes without an onEnabled callback, and shows a resume failure", async () => {
    mockStatus = buildStatus({ hasKeyring: true, syncEnabled: false });
    jest.mocked(resumeVaultSync).mockRejectedValueOnce(new VaultError("vault-key-unavailable"));
    const { onClose } = await renderSheet({ withOnEnabled: false });

    await fireEvent.press(button("vault.sync.resume"));
    expect(screen.getByText(t("vault.errors.keyUnavailable"))).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(button("vault.sync.resume"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers a fresh setup when sync is already on for this keyring", async () => {
    mockStatus = buildStatus({ hasKeyring: true, syncEnabled: true });
    await renderSheet();

    expect(button("vault.sync.continue")).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("vault.sync.resume") })).toBeNull();
  });

  it("needs a confirmed passphrase before setting up, and can go back", async () => {
    await renderSheet();
    await fillPassphrase("does not match");

    expect(button("vault.passphrase.submit")).toBeDisabled();
    await fireEvent(passphraseField(), "submitEditing");
    expect(setUpVaultSync).not.toHaveBeenCalled();

    await fireEvent.press(button("common.back"));
    expect(screen.getByText(t("vault.sync.warningBody"))).toBeTruthy();
  });

  it("shows progress, ignores closing while busy, and shows a setup error", async () => {
    const pending = deferred<Awaited<ReturnType<typeof setUpVaultSync>>>();
    jest.mocked(setUpVaultSync).mockReturnValueOnce(pending.promise);
    const { onClose } = await renderSheet();
    await fillPassphrase();

    await fireEvent(passphraseField(), "submitEditing");
    expect(setUpVaultSync).toHaveBeenCalledWith(PASSPHRASE);
    expect(screen.getByText(t("vault.passphrase.working"))).toBeTruthy();
    await fireEvent(passphraseField(), "submitEditing");
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(setUpVaultSync).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => pending.reject(new VaultError("vault-weak-passphrase")));
    expect(screen.getByText(t("vault.errors.weakPassphrase"))).toBeTruthy();
    expect(screen.queryByText(t("vault.passphrase.working"))).toBeNull();
  });

  it("shows the one-time code, blocks dismissal until saved, then turns sync on", async () => {
    const { onClose, onEnabled } = await renderSheet();
    await fillPassphrase();
    await fireEvent.press(button("vault.passphrase.submit"));

    expect(screen.getByText("word24")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("checkbox"));
    await fireEvent.press(screen.getByText("Done"));
    expect(onEnabled).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("word24")).toBeNull();

    // Still open (the parent hasn't hidden it yet): closing now just reports sync is on.
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(onEnabled).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("closes cleanly after saving the code without an onEnabled callback", async () => {
    const { onClose } = await renderSheet({ withOnEnabled: false });
    await fillPassphrase();
    await fireEvent.press(button("vault.passphrase.submit"));
    await fireEvent.press(screen.getByRole("checkbox"));
    await fireEvent.press(screen.getByText("Done"));
    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("starts over at the intro each time it opens", async () => {
    const { onClose, view } = await renderSheet();
    await fillPassphrase();

    await view.rerender(<VaultSyncSheet visible={false} onClose={onClose} />);
    await view.rerender(<VaultSyncSheet visible onClose={onClose} />);

    expect(screen.getByText(t("vault.sync.warningBody"))).toBeTruthy();
    await fireEvent.press(button("vault.sync.continue"));
    expect(passphraseField().props.value).toBe("");
  });
});
