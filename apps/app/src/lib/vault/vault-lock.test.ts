import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook, waitFor } from "@testing-library/react-native";

import { DB_KEYS } from "@/db/keys";
import { captureAppStateListener } from "@/test-support/app-state";

import {
  clearVaultUnlockSession,
  isVaultSessionUnlocked,
  markVaultUnlocked,
  shouldPromptVaultUnlock,
  useVaultLockActions,
  useVaultLockJournals,
  useVaultLockPrefReady,
  VAULT_UNLOCK_GRACE_MS,
  vaultLockPrefStore,
} from "./vault-lock";

const appState = captureAppStateListener();
const T0 = 1_800_000_000_000;

describe("vault lock", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    vaultLockPrefStore.setState({ lockJournals: false, isReady: false });
    clearVaultUnlockSession();
  });

  describe("pref store", () => {
    it("loads the stored pref on first use", async () => {
      await AsyncStorage.setItem(DB_KEYS.vaultLockJournals, "true");
      const { result } = await renderHook(() => ({
        lock: useVaultLockJournals(),
        ready: useVaultLockPrefReady(),
      }));
      await waitFor(() => expect(result.current.ready).toBe(true));
      expect(result.current.lock).toBe(true);
    });

    it("does not reload once the pref is ready", async () => {
      vaultLockPrefStore.setState({ lockJournals: true, isReady: true });
      const load = jest.spyOn(vaultLockPrefStore.getState(), "load");
      const { result } = await renderHook(() => useVaultLockJournals());
      expect(result.current).toBe(true);
      expect(load).not.toHaveBeenCalled();
    });

    it("persists the pref through the actions", async () => {
      const { result } = await renderHook(() => ({
        actions: useVaultLockActions(),
        lock: useVaultLockJournals(),
      }));
      await act(() => result.current.actions.setLockJournals(true));
      expect(result.current.lock).toBe(true);
      expect(await AsyncStorage.getItem(DB_KEYS.vaultLockJournals)).toBe("true");
    });

    it("keeps the unlock session when the pref is turned on", async () => {
      markVaultUnlocked(T0);
      await vaultLockPrefStore.getState().setLockJournals(true);
      expect(isVaultSessionUnlocked(T0 + 1)).toBe(true);
    });

    it("ends the unlock session when the pref is turned off", async () => {
      markVaultUnlocked(T0);
      await vaultLockPrefStore.getState().setLockJournals(false);
      expect(isVaultSessionUnlocked(T0 + 1)).toBe(false);
    });
  });

  describe("unlock session", () => {
    it("is locked before any unlock", () => {
      expect(isVaultSessionUnlocked(T0)).toBe(false);
    });

    it("stays unlocked within the grace period and locks after it", () => {
      markVaultUnlocked(T0);
      expect(isVaultSessionUnlocked(T0 + VAULT_UNLOCK_GRACE_MS - 1)).toBe(true);
      expect(isVaultSessionUnlocked(T0 + VAULT_UNLOCK_GRACE_MS)).toBe(false);
    });

    it("uses the current time by default", () => {
      markVaultUnlocked();
      expect(isVaultSessionUnlocked()).toBe(true);
    });

    it("locks when the app leaves the foreground and wires the listener once", () => {
      markVaultUnlocked(T0);
      markVaultUnlocked(T0);
      expect(appState.spy).toHaveBeenCalledTimes(1);

      appState.emit("active");
      expect(isVaultSessionUnlocked(T0 + 1)).toBe(true);

      appState.emit("background");
      expect(isVaultSessionUnlocked(T0 + 1)).toBe(false);
    });
  });

  it.each([
    [{ lockJournals: true, pinEnabled: true, sessionUnlocked: false }, true],
    [{ lockJournals: false, pinEnabled: true, sessionUnlocked: false }, false],
    [{ lockJournals: true, pinEnabled: false, sessionUnlocked: false }, false],
    [{ lockJournals: true, pinEnabled: true, sessionUnlocked: true }, false],
  ])("shouldPromptVaultUnlock(%p) → %p", (input, expected) => {
    expect(shouldPromptVaultUnlock(input)).toBe(expected);
  });
});
