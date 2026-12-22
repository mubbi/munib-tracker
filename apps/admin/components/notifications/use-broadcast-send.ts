"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import { type CreateBroadcastInput, createAdminBroadcast } from "@/lib/actions/broadcasts";
import {
  type BroadcastProgress,
  canConfirmSend,
  driveBroadcastBatches,
  postBroadcastProcess,
} from "@/lib/notifications/broadcastSendLoop";

const GENERIC_ERROR = "Could not start broadcast. Check Broadcast history before retrying.";

export type BroadcastSendInput = Omit<CreateBroadcastInput, "requestId">;

/**
 * Create + drive one broadcast per wizard session.
 *
 * - `requestId` is generated once per session and sent with the create, so the
 *   server returns the same broadcast for a repeated submit (double click, retry
 *   after a dropped response) instead of creating a second one.
 * - `inFlight` blocks a second click synchronously, before React re-renders the
 *   disabled button; after a successful create `sent` keeps Confirm disabled
 *   until the admin explicitly starts a new broadcast (`reset`).
 */
export function useBroadcastSend() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [isSending, startTransition] = useTransition();
  const [isRunning, setIsRunning] = useState(false);
  const [sent, setSent] = useState(false);
  const [progress, setProgress] = useState<BroadcastProgress | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  /**
   * Set when the server returned a broadcast an earlier submit of this session
   * already created (the first response was lost). Edits made since were NOT
   * applied — the wizard says so instead of reporting a fresh send.
   */
  const [replayedId, setReplayedId] = useState<number | null>(null);
  const inFlight = useRef(false);

  const send = useCallback(
    (
      input: BroadcastSendInput,
      handlers: {
        /** `replayed`: an earlier submit already created it (later edits not applied). */
        onScheduled: (replayed: boolean) => void;
        onDone: () => void;
        onFailed?: () => void;
      },
    ) => {
      if (inFlight.current || !canConfirmSend({ isSending, isRunning, sent })) return;
      inFlight.current = true;
      setSendError(null);
      startTransition(async () => {
        try {
          const result = await createAdminBroadcast({ ...input, requestId });
          if (!result.ok) {
            setSendError(result.error);
            handlers.onFailed?.();
            return;
          }
          setSent(true);
          setReplayedId(result.data.replayed ? result.data.broadcastId : null);
          if (result.data.scheduled) {
            handlers.onScheduled(result.data.replayed);
            return;
          }
          setIsRunning(true);
          try {
            await driveBroadcastBatches(
              result.data.broadcastId,
              result.data.totalUsers,
              postBroadcastProcess,
              setProgress,
            );
          } catch (err) {
            setSendError(err instanceof Error ? err.message : "Broadcast failed");
          } finally {
            setIsRunning(false);
          }
          handlers.onDone();
        } catch {
          setSendError(GENERIC_ERROR);
        } finally {
          inFlight.current = false;
        }
      });
    },
    [isRunning, isSending, requestId, sent],
  );

  /** Start a fresh session (new idempotency key) for another broadcast. */
  const reset = useCallback(() => {
    setRequestId(crypto.randomUUID());
    setSent(false);
    setProgress(null);
    setSendError(null);
    setReplayedId(null);
  }, []);

  return {
    send,
    reset,
    isSending,
    isRunning,
    sent,
    busy: isSending || isRunning,
    canConfirm: canConfirmSend({ isSending, isRunning, sent }),
    progress,
    sendError,
    replayedId,
    clearSendError: () => setSendError(null),
  };
}
