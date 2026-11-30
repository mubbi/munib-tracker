import * as LocalAuthentication from "expo-local-authentication";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { AppState, type AppStateStatus, Platform } from "react-native";

import {
  type BiometricUnlockLabelKey,
  resolveBiometricUnlockLabelKey,
} from "@/features/pin-lock/lib/biometric-unlock-label";
import { hashPin, normalizePin, verifyPinHash } from "@/features/pin-lock/lib/pin-crypto";
import {
  shouldLockOnForeground,
  shouldRecordBackgroundTransition,
} from "@/features/pin-lock/lib/pin-lock-app-state";
import { shouldDeferActionsUntilPinUnlock } from "@/features/pin-lock/lib/pin-lock-defer-actions";
import {
  BIOMETRIC_UNLOCK_KEY,
  clearPinLockStorage,
  LOCK_TIMEOUT_STORAGE_KEY,
  PIN_ENABLED_KEY,
  PIN_FAILED_ATTEMPTS_KEY,
  PIN_LOCKOUT_UNTIL_KEY,
  PIN_STORE_KEY,
} from "@/features/pin-lock/lib/pin-lock-storage";
import {
  attemptsRemainingBeforeLockout,
  computeLockoutAfterFailure,
} from "@/features/pin-lock/lib/pin-lockout";
import {
  clearWebPinRecord,
  isWebPinRecordAvailable,
  isWebPinRecordSessionOnly,
  postPinLockMessage,
  readWebPinRecord,
  readWebPinRecordState,
  subscribePinLockMessages,
  updateWebPinRecord,
  type WebPinRecord,
  type WebPinRecordRead,
} from "@/features/pin-lock/lib/web-pin-record";
import { attempt } from "@/lib/attempt";
import { isExpoGo } from "@/lib/notifications/platform";
import { isTV } from "@/lib/platform/is-tv";
import { deleteSecureItem, getSecureItem, setSecureItem } from "@/lib/storage/safe-secure-store";

/** Lock after this many ms in background (0 = lock immediately). */
export const LOCK_TIMEOUT_OPTIONS = [
  { value: 0, labelKey: "pinLock.immediately" },
  { value: 60_000, labelKey: "pinLock.after1Min" },
  { value: 300_000, labelKey: "pinLock.after5Min" },
] as const;

// Storage: SecureStore keys on iOS / Android; on web one encrypted record
// (`web-pin-record.ts`) — every write there is cross-tab atomic.
const web = () => Platform.OS === "web";

async function getStoredPinHash(): Promise<string | null> {
  if (web()) return (await readWebPinRecord()).hash;
  return getSecureItem(PIN_STORE_KEY);
}

async function setStoredPinHash(hash: string | null): Promise<boolean> {
  if (web()) {
    if (!isWebPinRecordAvailable()) return false;
    // The record exists only while App Lock is set up: removing the PIN removes it.
    if (hash == null) await clearWebPinRecord();
    else await updateWebPinRecord((r) => ({ ...r, hash }));
    return true;
  }
  if (hash) return setSecureItem(PIN_STORE_KEY, hash);
  await deleteSecureItem(PIN_STORE_KEY);
  return true;
}

async function getPinEnabled(): Promise<boolean> {
  if (web()) return (await readWebPinRecord()).enabled;
  const v = await getSecureItem(PIN_ENABLED_KEY);
  return v === "1";
}

async function setPinEnabled(enabled: boolean): Promise<boolean> {
  if (web()) {
    if (!isWebPinRecordAvailable()) return false;
    if (enabled) await updateWebPinRecord((r) => ({ ...r, enabled }));
    else await clearWebPinRecord();
    return true;
  }
  return setSecureItem(PIN_ENABLED_KEY, enabled ? "1" : "0");
}

async function getLockoutUntil(): Promise<number | null> {
  if (web()) return (await readWebPinRecord()).lockoutUntil;
  const v = await getSecureItem(PIN_LOCKOUT_UNTIL_KEY);
  if (v == null) return null;
  const ts = Number.parseInt(v, 10);
  return Number.isNaN(ts) ? null : ts;
}

async function persistLockoutUntil(ts: number | null): Promise<void> {
  if (web()) {
    if (isWebPinRecordAvailable()) await updateWebPinRecord((r) => ({ ...r, lockoutUntil: ts }));
    return;
  }
  if (ts != null) await setSecureItem(PIN_LOCKOUT_UNTIL_KEY, String(ts));
  else await deleteSecureItem(PIN_LOCKOUT_UNTIL_KEY);
}

async function getFailedAttempts(): Promise<number> {
  if (web()) return (await readWebPinRecord()).failedAttempts;
  const v = await getSecureItem(PIN_FAILED_ATTEMPTS_KEY);
  if (v == null) return 0;
  const n = Number.parseInt(v, 10);
  return Number.isNaN(n) || n < 0 ? 0 : n;
}

async function setFailedAttempts(n: number): Promise<void> {
  if (web()) {
    if (isWebPinRecordAvailable()) {
      await updateWebPinRecord((r) => ({ ...r, failedAttempts: Math.max(0, n) }));
    }
    return;
  }
  if (n > 0) await setSecureItem(PIN_FAILED_ATTEMPTS_KEY, String(n));
  else await deleteSecureItem(PIN_FAILED_ATTEMPTS_KEY);
}

/**
 * Counts one wrong PIN and returns the new total. On web the read and write are
 * one locked update, so two tabs failing at once can't lose an attempt.
 */
async function incrementFailedAttempts(): Promise<number> {
  if (web()) {
    if (!isWebPinRecordAvailable()) return 0;
    const next = await updateWebPinRecord((r) => ({ ...r, failedAttempts: r.failedAttempts + 1 }));
    return next.failedAttempts;
  }
  const attempts = (await getFailedAttempts()) + 1;
  await setFailedAttempts(attempts);
  return attempts;
}

// The relock delay is read with the rest of the record on web (`applyRecord`).
async function setLockTimeoutSetting(ms: number): Promise<void> {
  if (web()) {
    if (isWebPinRecordAvailable()) await updateWebPinRecord((r) => ({ ...r, lockTimeoutMs: ms }));
    return;
  }
  await setSecureItem(LOCK_TIMEOUT_STORAGE_KEY, String(ms));
}

/** Web: App Lock needs the encrypted record store; iOS / Android: always (Expo Go aside). */
export function isPinLockSupported(): boolean {
  if (isTV()) return false;
  if (web()) return isWebPinRecordAvailable();
  return Platform.OS === "ios" || Platform.OS === "android";
}

export interface PinLockContextValue {
  isPinEnabled: boolean;
  hasStoredPin: boolean;
  isLocked: boolean;
  isReady: boolean;
  pinSetupRequired: boolean;
  deferActionsUntilPinUnlock: boolean;
  unlockError: string | null;
  unlockErrorParams: Record<string, number> | null;
  /** Biometrics can unlock: the device supports them AND the user left the toggle on. */
  biometricsAvailable: boolean;
  /** Hardware present and enrolled (whether or not the user turned biometric unlock off). */
  biometricsSupported: boolean;
  /** Settings › App lock › biometric unlock (device, default on). */
  biometricUnlockEnabled: boolean;
  setBiometricUnlockEnabled: (enabled: boolean) => void;
  biometricUnlockLabelKey: BiometricUnlockLabelKey;
  isLockedOut: boolean;
  lockoutRemainingMs: number;
  clearUnlockError: () => void;
  lockTimeoutMs: number;
  setLockTimeoutMs: (ms: number) => void;
  enablePin: (pin: string) => Promise<boolean>;
  disablePin: (currentPin: string) => Promise<boolean>;
  setPin: (currentPin: string, newPin: string) => Promise<boolean>;
  unlock: (pin: string) => Promise<boolean>;
  unlockWithBiometrics: () => Promise<boolean>;
  lock: () => void;
  factoryResetPinLock: () => Promise<void>;
  /**
   * App Lock can be turned on here: iOS / Android, and web with WebCrypto —
   * except a private window without IndexedDB (`webSessionOnly`), where a PIN
   * could never be read after a reload. Always false on TV.
   */
  isSupported: boolean;
  /** Web private browsing (device key for this page only): App Lock isn't offered. */
  webSessionOnly: boolean;
  /**
   * Web: the stored PIN record can't be opened (`unreadable`: the browser lost
   * the key — never again) or can't be checked right now (`unavailable`). The
   * app stays locked either way; the lock screen explains and offers
   * {@link resetUnreadableAppLock} / {@link retryPinRecord}.
   */
  pinRecordProblem: "unreadable" | "unavailable" | null;
  /** Re-reads the web PIN record after an `unavailable` read. */
  retryPinRecord: () => Promise<void>;
  /**
   * Last resort for an `unreadable` record: erases this device's local data
   * (what "Reset app data" erases on the device — the private stores sealed with
   * the same lost key can't be read either) and turns App Lock off.
   */
  resetUnreadableAppLock: () => Promise<boolean>;
}

/** Lazy, so the provider's module graph doesn't pull every store the wipe touches. */
const loadWipeLocalData = () => import("@/lib/wipe-local-data");

const PinLockContext = createContext<PinLockContextValue | null>(null);

export function PinLockProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [isPinEnabled, setIsPinEnabled] = useState(false);
  const [hasStoredPin, setHasStoredPin] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockErrorParams, setUnlockErrorParams] = useState<Record<string, number> | null>(null);
  const [lockTimeoutMs, setLockTimeoutMsState] = useState(0);
  const [biometricsSupported, setBiometricsAvailable] = useState(false);
  const [biometricUnlockEnabled, setBiometricUnlockEnabledState] = useState(true);
  const biometricsAvailable = biometricsSupported && biometricUnlockEnabled;
  const [biometricUnlockLabelKey, setBiometricUnlockLabelKey] = useState<BiometricUnlockLabelKey>(
    "pinLock.unlockWithBiometrics",
  );
  const [lockoutUntil, setLockoutUntil] = useState<number | null>(null);
  const [lockoutRemainingMs, setLockoutRemainingMs] = useState(0);
  const [webSessionOnly, setWebSessionOnly] = useState(false);
  const [pinRecordProblem, setPinRecordProblem] = useState<"unreadable" | "unavailable" | null>(
    null,
  );
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null) ?? "active",
  );
  const backgroundedAtRef = useRef<number | null>(null);
  const wasBackgroundedRef = useRef(false);
  const biometricAuthInProgressRef = useRef(false);

  const clearUnlockError = useCallback(() => {
    setUnlockError(null);
    setUnlockErrorParams(null);
  }, []);

  const setLockTimeoutMs = useCallback((ms: number) => {
    setLockTimeoutMsState(ms);
    setLockTimeoutSetting(ms).catch(() => {});
  }, []);

  const setBiometricUnlockEnabled = useCallback((enabled: boolean) => {
    setBiometricUnlockEnabledState(enabled);
    if (Platform.OS !== "web") {
      setSecureItem(BIOMETRIC_UNLOCK_KEY, enabled ? "1" : "0").catch(() => {});
    }
  }, []);

  /** Locks this tab / app; on web the other open tabs lock too. */
  const lock = useCallback(() => {
    setIsLocked(true);
    if (web()) postPinLockMessage({ type: "locked" });
  }, []);

  const resetPinLockState = useCallback(() => {
    setUnlockError(null);
    setUnlockErrorParams(null);
    setLockoutUntil(null);
    setLockoutRemainingMs(0);
    setIsPinEnabled(false);
    setHasStoredPin(false);
    setIsLocked(false);
    setLockTimeoutMsState(0);
    setBiometricUnlockEnabledState(true);
  }, []);

  const factoryResetPinLock = useCallback(async () => {
    resetPinLockState();
    await clearPinLockStorage();
  }, [resetPinLockState]);

  /**
   * Web: mirror the encrypted record into state — on load (`lockIfOn`: every
   * page load starts locked) and whenever another tab changed it. A record
   * turned off elsewhere unlocks this tab; a lockout set elsewhere shows here.
   */
  const applyRecord = useCallback((record: WebPinRecord, lockIfOn: boolean) => {
    setIsPinEnabled(record.enabled);
    setHasStoredPin(record.hash != null);
    if (record.lockTimeoutMs != null) setLockTimeoutMsState(record.lockTimeoutMs);
    const now = Date.now();
    if (record.lockoutUntil != null && now < record.lockoutUntil) {
      setLockoutUntil(record.lockoutUntil);
      setLockoutRemainingMs(record.lockoutUntil - now);
    } else {
      setLockoutUntil(null);
      setLockoutRemainingMs(0);
    }
    if (!record.enabled || record.hash == null) setIsLocked(false);
    else if (lockIfOn) setIsLocked(true);
  }, []);

  /**
   * A web read: a readable record is mirrored; one that can't be read fails
   * closed — App Lock stays on and the app locked (never silently unlocked).
   */
  const applyRead = useCallback(
    (read: WebPinRecordRead, lockIfOn: boolean) => {
      if (read.kind === "ok") {
        setPinRecordProblem(null);
        applyRecord(read.record, lockIfOn);
        return;
      }
      setPinRecordProblem(read.kind);
      setIsPinEnabled(true);
      setHasStoredPin(true);
      setIsLocked(true);
    },
    [applyRecord],
  );

  const retryPinRecord = useCallback(async () => {
    if (!web()) return;
    applyRead(await readWebPinRecordState(), true);
  }, [applyRead]);

  const resetUnreadableAppLock = useCallback(async (): Promise<boolean> => {
    const outcome = await attempt(async () => {
      const { wipeLocalDeviceData } = await loadWipeLocalData();
      await wipeLocalDeviceData();
      await clearPinLockStorage();
    });
    if (!outcome.ok) return false;
    resetPinLockState();
    setPinRecordProblem(null);
    return true;
  }, [resetPinLockState]);

  const unlock = useCallback(
    async (pin: string): Promise<boolean> => {
      const now = Date.now();
      const until = lockoutUntil ?? (await getLockoutUntil());
      if (until != null && now < until) {
        setUnlockError("pinLock.lockedOut");
        return false;
      }
      const stored = await getStoredPinHash();
      if (!stored) {
        if (isPinEnabled) return false;
        await setFailedAttempts(0);
        await persistLockoutUntil(null);
        setLockoutUntil(null);
        setLockoutRemainingMs(0);
        setIsLocked(false);
        return true;
      }
      if (await verifyPinHash(pin, stored)) {
        setUnlockError(null);
        setUnlockErrorParams(null);
        await setFailedAttempts(0);
        await persistLockoutUntil(null);
        setLockoutUntil(null);
        setLockoutRemainingMs(0);
        setIsLocked(false);
        // Web: unlocking one tab unlocks the others.
        if (web()) postPinLockMessage({ type: "unlocked" });
        return true;
      }
      const attempts = await incrementFailedAttempts();
      const lockout = computeLockoutAfterFailure(attempts, now);
      if (lockout) {
        await persistLockoutUntil(lockout.until);
        setLockoutUntil(lockout.until);
        setLockoutRemainingMs(lockout.durationMs);
        setUnlockErrorParams(null);
        setUnlockError("pinLock.lockedOut");
      } else {
        const remaining = attemptsRemainingBeforeLockout(attempts);
        if (remaining > 0) {
          setUnlockErrorParams({ count: remaining });
          setUnlockError("pinLock.wrongPinAttemptsRemaining");
        } else {
          setUnlockErrorParams(null);
          setUnlockError("pinLock.wrongPin");
        }
      }
      return false;
    },
    [lockoutUntil, isPinEnabled],
  );

  const unlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    if (Platform.OS === "web" || !biometricUnlockEnabled) return false;
    biometricAuthInProgressRef.current = true;
    // `attempt()` instead of try blocks keeps this provider compilable by the React Compiler.
    const outcome = await attempt(async (): Promise<boolean> => {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHardware || !isEnrolled) {
        setUnlockError("pinLock.usePinToUnlock");
        return false;
      }
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: t("pinLock.biometricUnlockPrompt"),
        fallbackLabel: Platform.OS === "ios" ? "" : "Use PIN",
        disableDeviceFallback: true,
      });
      if (result.success) {
        setUnlockError(null);
        setUnlockErrorParams(null);
        await setFailedAttempts(0);
        await persistLockoutUntil(null);
        setLockoutUntil(null);
        setLockoutRemainingMs(0);
        backgroundedAtRef.current = null;
        setIsLocked(false);
        return true;
      }
      setUnlockError("pinLock.usePinToUnlock");
      return false;
    });
    if (!outcome.ok) setUnlockError("pinLock.usePinToUnlock");
    biometricAuthInProgressRef.current = false;
    return outcome.ok ? outcome.value : false;
  }, [t, biometricUnlockEnabled]);

  const enablePin = useCallback(async (pin: string): Promise<boolean> => {
    if (!isPinLockSupported()) return false;
    const digits = normalizePin(pin);
    if (!digits) return false;
    const outcome = await attempt(async (): Promise<boolean> => {
      const hash = await hashPin(digits);
      const hashWritten = await setStoredPinHash(hash);
      if (!hashWritten) return false;
      const enabledWritten = await setPinEnabled(true);
      if (!enabledWritten) {
        await setStoredPinHash(null).catch(() => {});
        return false;
      }
      setHasStoredPin(true);
      setIsPinEnabled(true);
      setIsLocked(false);
      return true;
    });
    return outcome.ok ? outcome.value : false;
  }, []);

  const disablePin = useCallback(
    async (currentPin: string): Promise<boolean> => {
      const ok = await unlock(currentPin);
      if (!ok) return false;
      await setStoredPinHash(null);
      await setPinEnabled(false);
      setHasStoredPin(false);
      setIsPinEnabled(false);
      setIsLocked(false);
      return true;
    },
    [unlock],
  );

  const setPin = useCallback(
    async (currentPin: string, newPin: string): Promise<boolean> => {
      const nextDigits = normalizePin(newPin);
      if (!nextDigits) return false;
      const stored = await getStoredPinHash();
      if (stored) {
        const currentDigits = normalizePin(currentPin);
        if (!currentDigits) return false;
        const ok = await unlock(currentDigits);
        if (!ok) return false;
      }
      const outcome = await attempt(async (): Promise<boolean> => {
        const hash = await hashPin(nextDigits);
        const written = await setStoredPinHash(hash);
        if (!written) return false;
        setHasStoredPin(true);
        return true;
      });
      return outcome.ok ? outcome.value : false;
    },
    [unlock],
  );

  useEffect(() => {
    void (async () => {
      if (web()) {
        // Web: no biometrics (WebAuthn is out of scope); the encrypted record
        // holds PIN, lockout and relock delay. Locked on every page load.
        if (isWebPinRecordAvailable()) {
          await attempt(async () => {
            const [read, sessionOnly] = await Promise.all([
              readWebPinRecordState(),
              isWebPinRecordSessionOnly(),
            ]);
            setWebSessionOnly(sessionOnly);
            applyRead(read, true);
          });
        }
        setIsReady(true);
        return;
      }
      if (isExpoGo() || isTV()) {
        setIsReady(true);
        return;
      }
      // On any init error, stay unlocked so app remains usable.
      await attempt(async () => {
        const [
          enabled,
          hash,
          timeoutStr,
          lockoutUntilTs,
          hasHardware,
          isEnrolled,
          authTypes,
          biometricPref,
        ] = await Promise.all([
          getPinEnabled(),
          getStoredPinHash(),
          getSecureItem(LOCK_TIMEOUT_STORAGE_KEY),
          getLockoutUntil(),
          LocalAuthentication.hasHardwareAsync(),
          LocalAuthentication.isEnrolledAsync(),
          LocalAuthentication.supportedAuthenticationTypesAsync(),
          getSecureItem(BIOMETRIC_UNLOCK_KEY),
        ]);
        setBiometricUnlockEnabledState(biometricPref !== "0");
        setIsPinEnabled(enabled);
        const pinIsStored = !!(hash && hash.length > 0);
        setHasStoredPin(pinIsStored);
        const biometricsReady = hasHardware && isEnrolled;
        setBiometricsAvailable(biometricsReady);
        if (biometricsReady) {
          setBiometricUnlockLabelKey(resolveBiometricUnlockLabelKey(authTypes));
        } else {
          setBiometricUnlockLabelKey("pinLock.unlockWithBiometrics");
        }
        if (typeof timeoutStr === "string") {
          const ms = Number.parseInt(timeoutStr, 10);
          if (!Number.isNaN(ms)) setLockTimeoutMsState(ms);
        }
        const now = Date.now();
        if (lockoutUntilTs != null && now < lockoutUntilTs) {
          setLockoutUntil(lockoutUntilTs);
          setLockoutRemainingMs(lockoutUntilTs - now);
        } else if (lockoutUntilTs != null) {
          setLockoutUntil(null);
          setLockoutRemainingMs(0);
          persistLockoutUntil(null).catch(() => {});
        }
        if (enabled && pinIsStored) {
          setIsLocked(true);
        }
      });
      setIsReady(true);
    })();
  }, [applyRead]);

  // Web, several tabs: a lock / unlock in another tab applies here, and a
  // record changed there (PIN set or removed, failed attempt, lockout) is re-read.
  useEffect(() => {
    if (!web() || !isWebPinRecordAvailable()) return;
    return subscribePinLockMessages((message) => {
      if (message.type === "unlocked") {
        setUnlockError(null);
        setUnlockErrorParams(null);
        setLockoutUntil(null);
        setLockoutRemainingMs(0);
        setIsLocked(false);
      } else if (message.type === "locked") {
        void readWebPinRecordState().then((read) => {
          if (read.kind !== "ok" || (read.record.enabled && read.record.hash != null)) {
            setIsLocked(true);
          }
        });
      } else {
        void readWebPinRecordState().then((read) => applyRead(read, false));
      }
    });
  }, [applyRead]);

  useEffect(() => {
    if (lockoutUntil == null) return;
    const interval = setInterval(() => {
      const now = Date.now();
      const remaining = Math.max(0, lockoutUntil - now);
      setLockoutRemainingMs(remaining);
      if (remaining === 0) {
        setLockoutUntil(null);
        setUnlockError(null);
        setUnlockErrorParams(null);
        persistLockoutUntil(null).catch(() => {});
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [lockoutUntil]);

  // Relock after the app was backgrounded for longer than the relock delay. On
  // web, react-native-web's AppState follows the Page Visibility API (a hidden
  // tab is "background"), so the same rule covers "tab hidden, then shown".
  useEffect(() => {
    if (!isPinEnabled || !hasStoredPin) return;

    const sub = AppState.addEventListener("change", (nextState) => {
      if (shouldRecordBackgroundTransition(nextState) && !biometricAuthInProgressRef.current) {
        wasBackgroundedRef.current = true;
        backgroundedAtRef.current = Date.now();
      }
      if (nextState === "active") {
        if (biometricAuthInProgressRef.current) {
          wasBackgroundedRef.current = false;
          backgroundedAtRef.current = null;
          appStateRef.current = nextState;
          return;
        }
        if (
          shouldLockOnForeground({
            wasBackgrounded: wasBackgroundedRef.current,
            backgroundedAt: backgroundedAtRef.current,
            lockTimeoutMs,
          })
        ) {
          setIsLocked(true);
          if (web()) postPinLockMessage({ type: "locked" });
        }
        wasBackgroundedRef.current = false;
        backgroundedAtRef.current = null;
        appStateRef.current = nextState;
      }
    });
    return () => sub.remove();
  }, [isPinEnabled, hasStoredPin, lockTimeoutMs]);

  const deferActionsUntilPinUnlock = shouldDeferActionsUntilPinUnlock(isReady, isLocked);
  const pinSetupRequired = isReady && isPinEnabled && !hasStoredPin;
  // Platform capability only (constant for the session): safe to compute in render.
  const isSupported = isPinLockSupported() && !webSessionOnly;

  const value = useMemo<PinLockContextValue>(
    () => ({
      isPinEnabled,
      hasStoredPin,
      isLocked,
      isReady,
      pinSetupRequired,
      deferActionsUntilPinUnlock,
      unlockError,
      unlockErrorParams,
      biometricsAvailable,
      biometricsSupported,
      biometricUnlockEnabled,
      setBiometricUnlockEnabled,
      biometricUnlockLabelKey,
      isLockedOut: lockoutRemainingMs > 0,
      lockoutRemainingMs,
      clearUnlockError,
      lockTimeoutMs,
      setLockTimeoutMs,
      enablePin,
      disablePin,
      setPin,
      unlock,
      unlockWithBiometrics,
      lock,
      factoryResetPinLock,
      isSupported,
      webSessionOnly,
      pinRecordProblem,
      retryPinRecord,
      resetUnreadableAppLock,
    }),
    [
      isSupported,
      webSessionOnly,
      pinRecordProblem,
      retryPinRecord,
      resetUnreadableAppLock,
      isPinEnabled,
      hasStoredPin,
      isLocked,
      isReady,
      pinSetupRequired,
      deferActionsUntilPinUnlock,
      unlockError,
      unlockErrorParams,
      biometricsAvailable,
      biometricsSupported,
      biometricUnlockEnabled,
      setBiometricUnlockEnabled,
      biometricUnlockLabelKey,
      lockoutRemainingMs,
      clearUnlockError,
      lockTimeoutMs,
      setLockTimeoutMs,
      enablePin,
      disablePin,
      setPin,
      unlock,
      unlockWithBiometrics,
      lock,
      factoryResetPinLock,
    ],
  );

  return <PinLockContext.Provider value={value}>{children}</PinLockContext.Provider>;
}

export function usePinLock() {
  const ctx = useContext(PinLockContext);
  if (!ctx) throw new Error("usePinLock must be used within PinLockProvider");
  return ctx;
}
