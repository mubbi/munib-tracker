import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { Text } from "react-native";

import { useRequireVaultUnlock, VaultLockGate } from "@/components/vault/vault-lock-gate";
import { VerifyPinModal } from "@/features/pin-lock/components/verify-pin-modal";
import type { PinLockContextValue } from "@/features/pin-lock/providers/pin-lock-provider";
import i18n from "@/i18n";
import { markVaultUnlocked } from "@/lib/vault/vault-lock";
import { lastProps } from "@/test-support/mock-calls";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

let mockPinLock: Partial<PinLockContextValue> = {};
jest.mock("@/features/pin-lock/providers/pin-lock-provider", () => ({
  usePinLock: () => mockPinLock,
}));

const mockLock = { journals: true, prefReady: true, sessionUnlocked: false };
jest.mock("@/lib/vault/vault-lock", () => ({
  useVaultLockJournals: () => mockLock.journals,
  useVaultLockPrefReady: () => mockLock.prefReady,
  isVaultSessionUnlocked: () => mockLock.sessionUnlocked,
  markVaultUnlocked: jest.fn(),
  shouldPromptVaultUnlock: jest.requireActual("@/lib/vault/vault-lock").shouldPromptVaultUnlock,
}));

jest.mock("@/features/pin-lock/components/verify-pin-modal", () => ({
  VerifyPinModal: jest.fn(({ visible }: { visible: boolean }) => {
    const { Text: MockText } = require("react-native");
    return visible ? <MockText>pin-prompt</MockText> : null;
  }),
}));

type VerifyProps = Parameters<typeof VerifyPinModal>[0];

const t = (key: string) => i18n.t(key);
const CONTENT = "private journal";

function setPinLock(overrides: Partial<PinLockContextValue> = {}) {
  mockPinLock = {
    isReady: true,
    isPinEnabled: true,
    hasStoredPin: true,
    biometricsAvailable: false,
    unlock: jest.fn(async (pin: string) => pin === "1234"),
    unlockWithBiometrics: jest.fn(async () => false),
    ...overrides,
  };
  return mockPinLock;
}

const renderGate = () =>
  renderWithTheme(
    <VaultLockGate>
      <Text>{CONTENT}</Text>
    </VaultLockGate>,
  );

/** Latest props the gate passed to the PIN prompt. */
const prompt = (): VerifyProps => lastProps(VerifyPinModal);
const flush = () => act(async () => {});

beforeEach(() => {
  Object.assign(mockLock, { journals: true, prefReady: true, sessionUnlocked: false });
  setPinLock();
  jest.mocked(markVaultUnlocked).mockClear();
  jest.mocked(VerifyPinModal).mockClear();
});

describe("VaultLockGate", () => {
  it("opens straight away when journals are not locked", async () => {
    mockLock.journals = false;
    await renderGate();
    await flush();

    expect(screen.getByText(CONTENT)).toBeTruthy();
    expect(mockPinLock.unlockWithBiometrics).not.toHaveBeenCalled();
  });

  it("opens without a prompt when no PIN is stored", async () => {
    setPinLock({ hasStoredPin: false });
    await renderGate();
    await flush();

    expect(screen.getByText(CONTENT)).toBeTruthy();
  });

  it("opens without a prompt inside the unlock grace period", async () => {
    mockLock.sessionUnlocked = true;
    await renderGate();
    await flush();

    expect(screen.getByText(CONTENT)).toBeTruthy();
  });

  it.each([
    ["the lock pref", () => (mockLock.prefReady = false), () => (mockLock.prefReady = true)],
    ["the PIN state", () => setPinLock({ isReady: false }), () => setPinLock()],
  ])("waits for %s to load before deciding", async (_label, notReady, becomeReady) => {
    notReady();
    const view = await renderGate();
    await flush();
    expect(screen.queryByText(CONTENT)).toBeNull();
    expect(screen.queryByText("pin-prompt")).toBeNull();
    expect(screen.queryByText(t("vault.lock.lockedTitle"))).toBeNull();

    becomeReady();
    await view.rerender(
      <VaultLockGate>
        <Text>{CONTENT}</Text>
      </VaultLockGate>,
    );
    await flush();
    expect(screen.getByText("pin-prompt")).toBeTruthy();
    expect(prompt().title).toBe(t("vault.lock.title"));
    expect(prompt().subtitle).toBe(t("vault.lock.subtitle"));
  });

  it("unlocks with biometrics first when enrolled", async () => {
    setPinLock({ biometricsAvailable: true, unlockWithBiometrics: jest.fn(async () => true) });
    await renderGate();
    await flush();

    expect(screen.getByText(CONTENT)).toBeTruthy();
    expect(markVaultUnlocked).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("pin-prompt")).toBeNull();
  });

  it("falls back to the PIN when biometrics fail, and opens on the right PIN", async () => {
    setPinLock({
      biometricsAvailable: true,
      unlockWithBiometrics: jest.fn(async () => {
        throw new Error("cancelled");
      }),
    });
    await renderGate();
    await flush();
    expect(screen.getByText("pin-prompt")).toBeTruthy();

    let ok: boolean | undefined;
    await act(async () => {
      ok = await prompt().onVerify("0000");
    });
    expect(ok).toBe(false);
    expect(screen.queryByText(CONTENT)).toBeNull();
    expect(markVaultUnlocked).not.toHaveBeenCalled();

    await act(async () => {
      ok = await prompt().onVerify("1234");
    });
    expect(ok).toBe(true);
    expect(markVaultUnlocked).toHaveBeenCalledTimes(1);
    expect(screen.getByText(CONTENT)).toBeTruthy();
  });

  it("shows a locked state when the prompt is dismissed, and retries from it", async () => {
    await renderGate();
    await flush();

    await act(async () => prompt().onClose());
    expect(screen.getByText(t("vault.lock.lockedTitle"))).toBeTruthy();
    expect(screen.getByText(t("vault.lock.lockedBody"))).toBeTruthy();
    expect(screen.queryByText("pin-prompt")).toBeNull();
    expect(markVaultUnlocked).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: t("vault.lock.unlock") }));
    await flush();
    expect(screen.getByText("pin-prompt")).toBeTruthy();
    await act(async () => {
      await prompt().onVerify("1234");
    });
    expect(screen.getByText(CONTENT)).toBeTruthy();
  });
});

describe("useRequireVaultUnlock", () => {
  it("rejects an earlier pending request when a new one starts", async () => {
    const { result } = await renderHookWithTheme(() => useRequireVaultUnlock());
    expect(result.current.ready).toBe(true);

    let first: Promise<boolean> | undefined;
    let second: Promise<boolean> | undefined;
    await act(async () => {
      first = result.current.requireVaultUnlock();
    });
    await act(async () => {
      second = result.current.requireVaultUnlock();
    });
    await expect(first).resolves.toBe(false);

    const element = result.current.unlockPrompt as ReactElement<VerifyProps>;
    expect(element.props.visible).toBe(true);
    await act(async () => element.props.onClose());
    await expect(second).resolves.toBe(false);
    expect((result.current.unlockPrompt as ReactElement<VerifyProps>).props.visible).toBe(false);
  });
});
