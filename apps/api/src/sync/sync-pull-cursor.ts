import { BadRequestException } from "@nestjs/common";

/**
 * Position of a paged pull, opaque to clients. It only ever selects rows of the
 * caller's own account (`userId` comes from the access token), so it needs no
 * signature: a forged cursor changes which of your own rows you get.
 */
export interface SyncPullCursor {
  /** `serverUpdatedAt` (epoch ms) of the last record already returned. */
  t: number;
  /** Row id of that record: the tie-break inside one millisecond. */
  i: string;
  /** `serverTime` of the first page, repeated on every page of the pull. */
  s: string;
  /**
   * Epoch ms of a `data_reset` marker the caller already has: the marker and
   * everything it superseded stay out of this pull.
   */
  r?: number;
}

/** Largest epoch-ms value a `Date` can hold. */
const MAX_DATE_MS = 8.64e15;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeSyncPullCursor(cursor: SyncPullCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeSyncPullCursor(value: string): SyncPullCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (parsed && typeof parsed === "object") {
      const { t, i, s, r } = parsed as Record<string, unknown>;
      if (
        typeof t === "number" &&
        Number.isSafeInteger(t) &&
        Math.abs(t) <= MAX_DATE_MS &&
        typeof i === "string" &&
        UUID.test(i) &&
        typeof s === "string" &&
        !Number.isNaN(Date.parse(s)) &&
        (r === undefined ||
          (typeof r === "number" && Number.isSafeInteger(r) && Math.abs(r) <= MAX_DATE_MS))
      ) {
        return { t, i, s: new Date(s).toISOString(), ...(r === undefined ? {} : { r }) };
      }
    }
  } catch {
    // Not base64url JSON: rejected below.
  }
  throw new BadRequestException("Invalid sync cursor");
}
