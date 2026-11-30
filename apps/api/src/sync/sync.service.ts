import { randomUUID } from "node:crypto";
import { stripPrivateSyncData } from "@munib-tracker/shared/validators/private-sync";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  PayloadTooLargeException,
} from "@nestjs/common";
import { parseISO } from "date-fns";
import { DataSource, type EntityManager, In } from "typeorm";
import { AuthService } from "../auth/auth.service";
import { assertWithinRateLimit } from "../common/durable-rate-limit";
import { SyncRecordEntity } from "../database/entities";
import { sanitizePreferencesSyncData } from "./dto/preferences.dto";
import { isValidQuranNotesRecord } from "./dto/quran-notes-payload.validator";
import {
  isRetiredSyncEntity,
  RETIRED_SYNC_ENTITIES,
  type SyncPullResponseDto,
  type SyncPushDto,
  type SyncPushResponseDto,
  type SyncRecordDto,
} from "./dto/sync.dto";
import { isValidVaultPayload } from "./dto/vault-payload.validator";
import {
  DEFAULT_SYNC_PULL_LIMIT,
  MAX_SYNC_BYTES_PER_USER,
  MAX_SYNC_PULL_LIMIT,
  MAX_SYNC_RECORDS_PER_USER,
  maxRecordDataBytes,
  SYNC_PULL_OVERLAP_MS,
  SYNC_PULL_PAGE_BYTES,
  SYNC_PUSH_CHUNK_SIZE,
  SYNC_RATE_LIMITS,
} from "./sync.limits";
import { decodeSyncPullCursor, encodeSyncPullCursor } from "./sync-pull-cursor";

/**
 * `sync_records.recordId` is `varchar(128)`: a longer id can never be stored,
 * and on Postgres it would fail the whole batch.
 */
const MAX_RECORD_ID_LENGTH = 128;

/** Reject client timestamps more than this far in the future (clock skew). */
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Server-managed reset marker ("Reset app data"): one row per account. */
const RESET_ENTITY = "data_reset";

/** Paging options of a pull; either one switches the pull to paged mode. */
export interface SyncPullPage {
  limit?: number;
  cursor?: string;
}

/** A pushed change that passed validation and may be written. */
interface PushCandidate {
  key: string;
  entity: string;
  recordId: string;
  /** The stored `data` column value (JSON) and its size. */
  json: string;
  bytes: number;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface SyncUsage {
  rows: number;
  bytes: number;
}

/**
 * Identity of a sync row within one user's data. Entities are
 * `@IsIn(SYNC_ENTITIES)` ids, which never contain ":".
 */
function recordKey(entity: string, recordId: string): string {
  return `${entity}:${recordId}`;
}

/**
 * Short-lived per-instance estimate of each account's usage, so the quota
 * costs an aggregate query once a minute per active account instead of once a
 * push. It is only ever used to decide that an account is far from its quota:
 * a push is never rejected without a fresh, exact read.
 */
const USAGE_CACHE_TTL_MS = 60_000;
const USAGE_CACHE_MAX_ENTRIES = 5_000;
const usageCache = new Map<string, SyncUsage & { expiresAt: number }>();

/** Test helper: forget cached usage between suites. */
export function resetSyncUsageCache(): void {
  usageCache.clear();
}

function overQuota(usage: SyncUsage): boolean {
  return usage.rows > MAX_SYNC_RECORDS_PER_USER || usage.bytes > MAX_SYNC_BYTES_PER_USER;
}

@Injectable()
export class SyncService {
  /** Tail of the SQLite transaction queue (see {@link inTransaction}). */
  private sqliteTransactions: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly dataSource: DataSource,
    private readonly authService: AuthService,
  ) {}

  /**
   * Changes the server has written since the caller's last pull.
   *
   * `since` is the `serverTime` of that pull, so it is compared with the
   * server-assigned `serverUpdatedAt`, never with `updatedAt` (the editing
   * device's clock, kept for last-write-wins only). A record edited offline at
   * 05:10 and pushed at 07:00 reaches a device whose cursor is 06:00 because the
   * server wrote it at 07:00 (DB-1). The same holds for tombstones.
   *
   * **Commit visibility.** A row is stamped when its statement runs but only
   * becomes visible when its transaction commits, and `serverTime` comes from
   * this instance's clock while rows are stamped by the database. So a row can
   * be stamped just before a pull's `serverTime` and be invisible to that pull.
   * Two things keep it from being lost:
   * 1. `serverTime` is read *before* the query, so nothing the query could not
   *    see is ever older than the cursor by more than that gap;
   * 2. every pull reaches `SYNC_PULL_OVERLAP_MS` behind `since`.
   * Rows inside the overlap are sent again. That is safe because the client
   * applies records with last-write-wins on `updatedAt`, which is idempotent.
   * The one non-idempotent record is the `data_reset` marker (it wipes the
   * device), handled below.
   *
   * **Reset marker.** "Reset app data" tombstones every row and writes a
   * `data_reset` marker with a server-assigned `updatedAt`.
   * - Single-response pulls (no `limit`; every build before paging) get the
   *   marker exactly as before: when its `updatedAt` is after `since`. Those
   *   builds wipe on every marker they receive, so it must never ride the overlap.
   * - Paged pulls get it through the cursor like any row (overlap included, so
   *   a reset that commits during a pull is not missed); paging clients skip a
   *   marker they already applied.
   * - When the marker is not part of a pull, neither is anything it superseded
   *   (`updatedAt` at or before the reset): the client would have discarded
   *   those rows had the marker been there.
   *
   * Paged mode orders by `(serverUpdatedAt, id)` and returns `nextCursor` while
   * records remain; a row rewritten during the pull moves to the end of that
   * order, so it is delivered again rather than skipped.
   */
  async pull(
    accessToken: string,
    since?: string,
    page?: SyncPullPage,
  ): Promise<SyncPullResponseDto> {
    const user = await this.requireSyncedUser(accessToken);
    await this.assertWithinRateLimits("pull", user.userId);

    const paged = page?.limit != null || page?.cursor != null;
    const cursor = page?.cursor ? decodeSyncPullCursor(page.cursor) : null;
    // Before any read: see "Commit visibility" above.
    const serverTime = cursor?.s ?? new Date().toISOString();
    const repository = this.dataSource.getRepository(SyncRecordEntity);

    const sinceDate = !cursor && since ? parseISO(since) : null;
    const from =
      sinceDate && !Number.isNaN(sinceDate.getTime())
        ? new Date(sinceDate.getTime() - SYNC_PULL_OVERLAP_MS)
        : null;
    /** Set when the caller already has the reset marker: skip it and what it superseded. */
    let supersededAt = cursor?.r != null ? new Date(cursor.r) : null;
    let resetMarker: SyncRecordEntity | null = null;
    if (from && sinceDate) {
      const marker = await repository.findOne({
        where: { userId: user.userId, entity: RESET_ENTITY, recordId: RESET_ENTITY },
      });
      if (marker) {
        const deliver = paged ? marker.serverUpdatedAt > from : marker.updatedAt > sinceDate;
        if (deliver) resetMarker = marker;
        else supersededAt = marker.updatedAt;
      }
    }

    const stamp = this.serverStampSql("r");
    const query = repository
      .createQueryBuilder("r")
      .where("r.userId = :userId", { userId: user.userId })
      // Rows of a retired entity are never returned (old rows linger until a
      // push of that entity drops them, or the D46 migration for khushu_journal).
      .andWhere("r.entity NOT IN (:...retired)", { retired: [...RETIRED_SYNC_ENTITIES] });
    if (from) query.andWhere(`${stamp} > :from`, { from });
    if (supersededAt) {
      query.andWhere("r.entity <> :reset AND r.updatedAt > :supersededAt", {
        reset: RESET_ENTITY,
        supersededAt,
      });
    } else if (from && !paged) {
      // Added below by its own rule (`updatedAt`, not the overlapped cursor).
      query.andWhere("r.entity <> :reset", { reset: RESET_ENTITY });
    }

    if (!paged) {
      const records = await query.orderBy("r.updatedAt", "ASC").getMany();
      if (resetMarker) {
        records.push(resetMarker);
        records.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
      }
      return { changes: records.map((record) => this.toDto(record)), serverTime };
    }

    if (cursor) {
      // Keyset: strictly after the last returned (serverUpdatedAt, id). The
      // `>=` term is redundant but lets Postgres seek in the index.
      query.andWhere(`${stamp} >= :at AND (${stamp} > :at OR r.id > :id)`, {
        at: new Date(cursor.t),
        id: cursor.i,
      });
    }
    const limit = Math.min(page?.limit ?? DEFAULT_SYNC_PULL_LIMIT, MAX_SYNC_PULL_LIMIT);
    const rows = await query
      .orderBy(stamp, "ASC")
      .addOrderBy("r.id", "ASC")
      .limit(limit + 1)
      .getMany();

    const changes: SyncRecordDto[] = [];
    let pageBytes = 0;
    let last: SyncRecordEntity | undefined;
    for (const row of rows.slice(0, limit)) {
      if (changes.length > 0 && pageBytes >= SYNC_PULL_PAGE_BYTES) break;
      const dto = this.toDto(row);
      pageBytes += Buffer.byteLength(JSON.stringify(dto.data));
      changes.push(dto);
      last = row;
    }
    const hasMore = last != null && changes.length < rows.length;
    return {
      changes,
      serverTime,
      ...(hasMore && last
        ? {
            nextCursor: encodeSyncPullCursor({
              t: last.serverUpdatedAt.getTime(),
              i: last.id,
              s: serverTime,
              ...(supersededAt ? { r: supersededAt.getTime() } : {}),
            }),
          }
        : {}),
    };
  }

  /**
   * Stores pushed changes with last-write-wins on `updatedAt`.
   *
   * The whole batch is one transaction of a few statements (DB-3): the changes
   * are folded per record in memory, then written with a multi-row
   * `INSERT ... ON CONFLICT DO UPDATE ... WHERE stored.updatedAt <= new.updatedAt`.
   * The comparison runs inside the statement, under the row lock, so two
   * devices pushing the same record at once cannot both "win" and the older
   * write can never land last; a concurrent first insert of one record is an
   * update for whoever comes second, not a unique violation. Rows the statement
   * did not write are the conflicts: the stored (newer) version is returned.
   *
   * Per record, as before: an unparseable timestamp, an over-long id, an
   * invalid vault / ayah-notes payload (H2) or an oversized payload is skipped
   * (counted as accepted, never stored, never fails the batch, never logged);
   * a retired entity stores nothing and drops the account's old rows of it; a
   * far-future `updatedAt` is clamped to now. A `data_reset` change rejects
   * the request before anything is written.
   */
  async push(accessToken: string, dto: SyncPushDto): Promise<SyncPushResponseDto> {
    const user = await this.requireSyncedUser(accessToken);
    await this.assertWithinRateLimits("push", user.userId);
    if (dto.changes.some((change) => change.entity === RESET_ENTITY)) {
      throw new BadRequestException("data_reset is server-managed");
    }

    const now = Date.now();
    const retired = new Set<string>();
    /** Per record: the change that wins inside this batch. */
    const winners = new Map<string, PushCandidate>();
    /** Per change, in request order: its candidate, or null when skipped. */
    const outcomes: (PushCandidate | null)[] = [];
    /** Changes that lost to an earlier change of the same record in this batch. */
    const batchLosers = new Set<PushCandidate>();

    for (const change of dto.changes) {
      const candidate = this.toCandidate(change, now, retired);
      outcomes.push(candidate);
      if (!candidate) continue;
      // Repeated records keep request order: a change is written over the
      // earlier one unless that one is strictly newer (then it is a conflict).
      const current = winners.get(candidate.key);
      if (current && current.updatedAt > candidate.updatedAt) batchLosers.add(candidate);
      else winners.set(candidate.key, candidate);
    }

    // Key order gives concurrent pushes one lock order (no deadlocks). Keys are unique here.
    const rows = [...winners.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    const growth: SyncUsage = {
      rows: rows.length,
      bytes: rows.reduce((total, row) => total + row.bytes, 0),
    };
    const quota = await this.usageBeforePush(user.userId, growth);

    const stored = await this.inTransaction(async (manager) => {
      for (const entity of retired) {
        await manager.delete(SyncRecordEntity, { userId: user.userId, entity });
      }
      const written = await this.upsert(manager, user.userId, rows);
      const rejected = outcomes.filter(
        (candidate): candidate is PushCandidate =>
          candidate != null && (batchLosers.has(candidate) || !written.has(candidate.key)),
      );
      const current = await this.loadStored(manager, user.userId, rejected);
      if (quota.nearLimit) {
        // Exact, inside the transaction: throwing here rolls the batch back.
        const after = await this.readUsage(manager, user.userId);
        const grew = after.rows > quota.usage.rows || after.bytes > quota.usage.bytes;
        if (grew && overQuota(after)) {
          throw new PayloadTooLargeException("Cloud sync storage quota exceeded");
        }
        quota.usage = after;
      }
      return { written, current };
    });
    this.rememberUsage(
      user.userId,
      quota.nearLimit
        ? quota.usage
        : { rows: quota.usage.rows + growth.rows, bytes: quota.usage.bytes + growth.bytes },
    );

    const conflicts: SyncRecordDto[] = [];
    for (const candidate of outcomes) {
      if (!candidate) continue;
      if (!batchLosers.has(candidate) && stored.written.has(candidate.key)) continue;
      const row = stored.current.get(candidate.key);
      // Gone only if the row was deleted in between (account reset/deletion).
      if (row) conflicts.push(this.toDto(row));
    }

    return {
      accepted: dto.changes.length - conflicts.length,
      conflicts,
      serverTime: new Date().toISOString(),
    };
  }

  /**
   * One database transaction. Postgres gives each its own pooled connection.
   * The SQLite test driver has a single connection, where two overlapping
   * transactions would nest into one another, so there they run one at a time.
   */
  private inTransaction<T>(run: (manager: EntityManager) => Promise<T>): Promise<T> {
    if (this.dataSource.options.type === "postgres") return this.dataSource.transaction(run);
    const next = this.sqliteTransactions.then(() => this.dataSource.transaction(run));
    this.sqliteTransactions = next.catch(() => undefined);
    return next;
  }

  /** Validates one pushed change; `null` means "skip it" (see {@link push}). */
  private toCandidate(change: SyncRecordDto, now: number, retired: Set<string>) {
    const clientUpdatedAt = parseISO(change.updatedAt);
    if (Number.isNaN(clientUpdatedAt.getTime()) || change.id.length > MAX_RECORD_ID_LENGTH) {
      return null;
    }
    if (isRetiredSyncEntity(change.entity)) {
      retired.add(change.entity);
      return null;
    }
    if (
      !isValidVaultPayload(change.entity, change.data) ||
      !isValidQuranNotesRecord(change.entity, change.data)
    ) {
      return null;
    }
    const deletedAt = change.deletedAt ? parseISO(change.deletedAt) : null;
    if (deletedAt && Number.isNaN(deletedAt.getTime())) return null;
    const json = JSON.stringify(this.storableData(change.entity, change.data));
    const bytes = Buffer.byteLength(json);
    if (bytes > maxRecordDataBytes(change.entity)) return null;

    const candidate: PushCandidate = {
      key: recordKey(change.entity, change.id),
      entity: change.entity,
      recordId: change.id,
      json,
      bytes,
      // Clamp far-future client clocks so they cannot permanently win LWW.
      updatedAt:
        clientUpdatedAt.getTime() > now + MAX_FUTURE_SKEW_MS ? new Date(now) : clientUpdatedAt,
      deletedAt,
    };
    return candidate;
  }

  /**
   * Writes `rows` (one per record) and returns the keys actually written. A
   * row whose stored `updatedAt` is newer is left untouched and not returned.
   * The statement is the same on Postgres and on the SQLite test driver; only
   * the placeholders and value encoding come from the driver.
   */
  private async upsert(
    manager: EntityManager,
    userId: string,
    rows: PushCandidate[],
  ): Promise<Set<string>> {
    const written = new Set<string>();
    const runner = manager.queryRunner;
    if (!rows.length || !runner) return written;

    const { driver } = this.dataSource;
    const metadata = this.dataSource.getMetadata(SyncRecordEntity);
    const column = (property: string) => {
      const found = metadata.findColumnWithPropertyName(property);
      if (!found) throw new Error(`sync_records has no column ${property}`);
      return found;
    };
    const name = (property: string) => driver.escape(column(property).databaseName);
    const encode = (property: string, value: Date | null) =>
      value ? driver.preparePersistentValue(value, column(property)) : null;
    const table = driver.escape(metadata.tableName);
    const columns = [
      "id",
      "userId",
      "entity",
      "recordId",
      "data",
      "updatedAt",
      "deletedAt",
      "serverUpdatedAt",
    ];
    const overwrite = ["data", "updatedAt", "deletedAt", "serverUpdatedAt"]
      .map((property) => `${name(property)} = EXCLUDED.${name(property)}`)
      .join(", ");

    for (let start = 0; start < rows.length; start += SYNC_PUSH_CHUNK_SIZE) {
      // On Postgres the table's trigger replaces this with the database clock.
      const stampedAt = new Date();
      const parameters: unknown[] = [];
      const tuples = rows.slice(start, start + SYNC_PUSH_CHUNK_SIZE).map((row) => {
        const values = [
          randomUUID(),
          userId,
          row.entity,
          row.recordId,
          row.json,
          encode("updatedAt", row.updatedAt),
          encode("deletedAt", row.deletedAt),
          encode("serverUpdatedAt", stampedAt),
        ];
        const placeholders = values.map((value) => {
          parameters.push(value);
          return driver.createParameter("p", parameters.length - 1);
        });
        return `(${placeholders.join(", ")})`;
      });
      const result = await runner.query(
        `INSERT INTO ${table} (${columns.map(name).join(", ")}) VALUES ${tuples.join(", ")} ` +
          `ON CONFLICT (${name("userId")}, ${name("entity")}, ${name("recordId")}) ` +
          `DO UPDATE SET ${overwrite} ` +
          // Equal timestamps overwrite, as before (a re-push is not a conflict).
          `WHERE ${table}.${name("updatedAt")} <= EXCLUDED.${name("updatedAt")} ` +
          `RETURNING ${name("entity")} AS "entity", ${name("recordId")} AS "recordId"`,
        parameters,
        true,
      );
      for (const record of (result.records ?? []) as { entity: string; recordId: string }[]) {
        written.add(recordKey(record.entity, record.recordId));
      }
    }
    return written;
  }

  /** The stored rows of `candidates`, keyed by {@link recordKey} (one query). */
  private async loadStored(
    manager: EntityManager,
    userId: string,
    candidates: PushCandidate[],
  ): Promise<Map<string, SyncRecordEntity>> {
    const stored = new Map<string, SyncRecordEntity>();
    if (!candidates.length) return stored;
    const wanted = new Set(candidates.map((candidate) => candidate.key));
    const rows = await manager.find(SyncRecordEntity, {
      where: {
        userId,
        entity: In([...new Set(candidates.map((candidate) => candidate.entity))]),
        recordId: In([...new Set(candidates.map((candidate) => candidate.recordId))]),
      },
    });
    for (const row of rows) {
      const key = recordKey(row.entity, row.recordId);
      if (wanted.has(key)) stored.set(key, row);
    }
    return stored;
  }

  /**
   * The account's usage before this push, and whether the push could take it
   * over quota (`growth` is an upper bound: every record new, nothing
   * replaced). Only then does {@link push} pay for an exact check.
   */
  private async usageBeforePush(
    userId: string,
    growth: SyncUsage,
  ): Promise<{ usage: SyncUsage; nearLimit: boolean }> {
    const projected = (usage: SyncUsage) =>
      overQuota({ rows: usage.rows + growth.rows, bytes: usage.bytes + growth.bytes });
    const cached = usageCache.get(userId);
    if (cached && cached.expiresAt > Date.now() && !projected(cached)) {
      return { usage: { rows: cached.rows, bytes: cached.bytes }, nearLimit: false };
    }
    const usage = await this.readUsage(this.dataSource.manager, userId);
    return { usage, nearLimit: projected(usage) };
  }

  private async readUsage(manager: EntityManager, userId: string): Promise<SyncUsage> {
    const raw = await manager
      .createQueryBuilder(SyncRecordEntity, "r")
      .select("COUNT(*)", "rows")
      // octet_length reads the stored size: no detoast of large values on Postgres.
      .addSelect("COALESCE(SUM(OCTET_LENGTH(r.data)), 0)", "bytes")
      .where("r.userId = :userId", { userId })
      .getRawOne<{ rows: string | number; bytes: string | number }>();
    return { rows: Number(raw?.rows ?? 0), bytes: Number(raw?.bytes ?? 0) };
  }

  private rememberUsage(userId: string, usage: SyncUsage): void {
    if (usageCache.size >= USAGE_CACHE_MAX_ENTRIES) usageCache.clear();
    usageCache.set(userId, { ...usage, expiresAt: Date.now() + USAGE_CACHE_TTL_MS });
  }

  /**
   * `serverUpdatedAt` as a comparable SQL expression. SQLite (tests) stores
   * datetimes as text, and rows stamped by SQLite itself have no milliseconds
   * while rows stamped here do, so the text is normalised first. Postgres
   * compares the `timestamptz(3)` column directly (and can use its index).
   */
  private serverStampSql(alias: string): string {
    return this.dataSource.options.type === "postgres"
      ? `${alias}.serverUpdatedAt`
      : `strftime('%Y-%m-%d %H:%M:%f', ${alias}.serverUpdatedAt)`;
  }

  private async assertWithinRateLimits(kind: "pull" | "push", userId: string): Promise<void> {
    for (const { window, limit, windowMs } of SYNC_RATE_LIMITS) {
      await assertWithinRateLimit(
        { key: `sync:${kind}:${window}:${userId}`, limit, windowMs },
        "Too many sync requests",
      );
    }
  }

  private async requireSyncedUser(accessToken: string) {
    const user = await this.authService.getCurrentUser(accessToken);

    if (user.accountType === "guest") {
      throw new ForbiddenException("Cloud sync is disabled for guest accounts");
    }

    return user;
  }

  /**
   * What is persisted for a pushed record: preferences are sanitized, and the
   * D46 private fields (excused reasons, exact coordinates) are stripped so an
   * old client can't store them in plaintext.
   */
  private storableData(entity: string, data: Record<string, unknown>): Record<string, unknown> {
    const clean = entity === "preferences" ? sanitizePreferencesSyncData(data) : data;
    return stripPrivateSyncData(entity, clean);
  }

  private toDto(record: SyncRecordEntity): SyncRecordDto {
    return {
      entity: record.entity as SyncRecordDto["entity"],
      id: record.recordId,
      // Defense in depth for rows stored before D46 (the migration strips them).
      data: stripPrivateSyncData(record.entity, record.data),
      updatedAt: record.updatedAt.toISOString(),
      deletedAt: record.deletedAt?.toISOString(),
    };
  }
}
