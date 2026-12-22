/**
 * Give up on a listener source that stops sending bytes (D91). A host that hangs
 * — before the first byte or mid-file — would otherwise block the whole source
 * chain: neither `fetch` nor the native download task has an idle timeout we can
 * rely on (iOS waits up to 60 s per packet, Android and browsers can wait
 * minutes). When no new byte arrives for `MODEL_STALL_TIMEOUT_MS` the watchdog
 * calls `onStall` (cancel the request); the store then throws `no-connection`
 * with `STALLED_MESSAGE`, so the chain moves on to the next source.
 */

export const MODEL_STALL_TIMEOUT_MS = 30_000;
export const STALLED_MESSAGE = "stalled";

export type StallWatchdog = {
  /** True once the timer fired; the request was cancelled because of it. */
  readonly stalled: boolean;
  /** Bytes received so far; the timer restarts only when the count grows. */
  progress(bytes: number): void;
  stop(): void;
};

export function startStallWatchdog(
  onStall: () => void,
  timeoutMs: number = MODEL_STALL_TIMEOUT_MS,
): StallWatchdog {
  let stalled = false;
  let stopped = false;
  let best = -1;
  const fire = () => {
    if (stopped) return;
    stalled = true;
    stopped = true;
    onStall();
  };
  let timer = setTimeout(fire, timeoutMs);
  return {
    get stalled() {
      return stalled;
    },
    progress(bytes) {
      if (stopped || bytes <= best) return;
      best = bytes;
      clearTimeout(timer);
      timer = setTimeout(fire, timeoutMs);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
