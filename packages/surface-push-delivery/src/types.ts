export type SurfaceChannel = "expo" | "web_push";

export type SurfaceJobStatus = "pending" | "processing" | "delivered" | "failed" | "cancelled";

export type SurfaceRegistrationStatus = "active" | "ended" | "invalid" | "expired";

export type SurfaceSendResult =
  | {
      ok: true;
      /** Expo push ticket id, for the later receipt check (Expo only). */
      ticketId?: string;
    }
  | {
      ok: false;
      status?: number;
      reason: string;
      retryable: boolean;
      invalidateToken: boolean;
    };

export type SurfaceRegistrationRecord = {
  id: number;
  channel: SurfaceChannel;
  /** Opaque token / subscription JSON ciphertext or plaintext depending on channel. */
  target: string;
  status: SurfaceRegistrationStatus;
  expiresAt: Date | null;
  lastPushAt?: Date | null;
};

export type SurfaceJobRecord = {
  id: string;
  registrationId: number;
  channel: SurfaceChannel;
  phase: string;
  executeAt: Date;
  staleAt: Date | null;
  payloadJson: string;
  status: SurfaceJobStatus;
  attempts: number;
  lastError: string | null;
  deliveredAt: Date | null;
  qstashMessageId?: string | null;
  /** Earliest time the cron path may retry this job (backoff); `null` = as soon as due. */
  nextAttemptAt?: Date | null;
  /** Expo ticket id of the delivered push, cleared once its receipt was checked. */
  expoTicketId?: string | null;
  registration: SurfaceRegistrationRecord;
};

/** A delivered Expo job whose push receipt has not been checked yet. */
export type ExpoTicketRecord = {
  jobId: string;
  registrationId: number;
  ticketId: string;
  deliveredAt: Date;
};

/**
 * Optional store capability for the Expo receipt check (JOB-6). Stores that
 * don't implement it simply skip receipts.
 */
export interface SurfaceReceiptStore {
  /** Delivered Expo jobs with an unchecked ticket, delivered at or before `deliveredBefore`, oldest first. */
  listUncheckedExpoTickets(deliveredBefore: Date, limit: number): Promise<ExpoTicketRecord[]>;
  /** Clear the ticket ids of these jobs (receipt seen, or too old to fetch). */
  markExpoTicketsChecked(jobIds: string[]): Promise<void>;
  /** Mark a registration `invalid` (Expo reported `DeviceNotRegistered`). */
  invalidateRegistration(registrationId: number): Promise<void>;
}

export interface SurfaceJobStore {
  /**
   * Atomically claim a pending job (`pending` → `processing`) and count the
   * attempt (`attempts + 1`) in the same statement, so a worker that dies
   * mid-send still used one up. Returns false if it lost the race.
   */
  claimJob(jobId: string): Promise<boolean>;
  getJobWithRegistration(jobId: string): Promise<SurfaceJobRecord | null>;
  saveJob(job: SurfaceJobRecord): Promise<void>;
  /**
   * Record a delivery's outcome on its registration. `registration` is the
   * job's snapshot, which can be older than a re-registration that ran during
   * the provider call (new expiry, re-activated, new jobs). So:
   * - `status` `active`: write `lastPushAt` only;
   * - any other `status`: write the status only, and only while the row is
   *   still `active` with an `expiresAt` no later than the snapshot's (never
   *   re-activate a row, never undo a newer registration);
   * - never write the target, channel or `expiresAt`, and never insert a row
   *   that was deleted meanwhile.
   * Returns whether the row was updated.
   */
  saveRegistration(registration: SurfaceRegistrationRecord): Promise<boolean>;
  cancelPendingForRegistration(registrationId: number, reason: string): Promise<string[]>;
  /**
   * `processing` jobs whose lease expired (last touched before `now - leaseMs`)
   * take the state from `expiredLeaseUpdate` (constants): backed off `pending`,
   * or `failed` at the attempt cap.
   */
  recoverExpiredLeases(leaseMs: number, now?: Date): Promise<void>;
  listDuePendingJobIds(limit: number, now?: Date): Promise<string[]>;
  /**
   * True when a later phase for the same registration is already due or
   * delivered — a retried older job would replace the newer notification
   * (same tag / ongoing id) with stale content.
   */
  hasNewerDueJob(
    job: Pick<SurfaceJobRecord, "id" | "registrationId" | "executeAt">,
    now: Date,
  ): Promise<boolean>;
  deleteOldJobs(cutoff: Date): Promise<number>;
  /** Mark active registrations past `expiresAt` as expired; return their ids for cancel. */
  expireRegistrations(now: Date): Promise<number[]>;
  /** Delete non-active registrations (and cascaded jobs) last touched before `cutoff`. */
  deleteOldInactiveRegistrations(cutoff: Date): Promise<number>;
}

/** Outcome of one delivery attempt (for dispatch counters and logs). */
export type SurfaceDeliveryOutcome =
  /** Sent and accepted by the provider. */
  | "delivered"
  /** Nothing to do: missing / terminal job. */
  | "skipped"
  /** Not sent on purpose: stale, superseded, registration ended/expired. */
  | "cancelled"
  /** Provider rejected the target; registration invalidated. */
  | "invalidated"
  /** Permanent failure, or retries exhausted. */
  | "failed";

export type SurfaceSendOptions = {
  /** Provider-side TTL; past this the phase is stale and must not be shown. */
  ttlSeconds?: number;
};

export type SurfaceSender = {
  channel: SurfaceChannel;
  send(
    target: string,
    payloadJson: string,
    options?: SurfaceSendOptions,
  ): Promise<SurfaceSendResult>;
};

export class SurfaceDeliveryError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NOT_CONFIGURED"
      | "TOO_EARLY"
      | "IN_FLIGHT"
      | "NOT_FOUND"
      | "TRANSIENT"
      | "INVALID_TARGET",
    readonly retryable = false,
  ) {
    super(message);
    this.name = "SurfaceDeliveryError";
  }
}
