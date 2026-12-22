import { childAgeBand } from "@munib-tracker/shared/circles";
import {
  dueFamilyDigestWeek,
  FAMILY_DIGEST_EVENT,
  type FamilyDigestCounts,
  type FamilyDigestWeek,
  familyDigestDedupeKey,
  familyDigestHref,
  familyDigestPushCopy,
  shouldSendFamilyDigest,
  summarizeFamilyWeek,
} from "@munib-tracker/shared/circles/push";
import { Injectable, Logger, Optional } from "@nestjs/common";
import { Between, DataSource, In, IsNull, Like } from "typeorm";
import { CronRunRecorder, recordCronRun } from "../cron-runs/cron-run-recorder.service";
import {
  ChildProfileEntity,
  CircleDailySignalEntity,
  CircleEntity,
  CircleMemberEntity,
  InAppNotificationEntity,
  UserEntity,
} from "../database/entities";
import { isUniqueViolation } from "../database/unique-violation";
import { tryAcquireCronLock } from "../redis/redisCronLock";
import { CirclePushService } from "./circle-push.service";

/**
 * One pass per this window: durable across instances through a Redis lock on
 * the 15-minute bucket; without Redis each process falls back to its own
 * throttle (the unique inbox dedupe keeps that correct, just costlier).
 */
export const FAMILY_DIGEST_RUN_INTERVAL_MS = 15 * 60_000;
const RUN_INTERVAL_MS = FAMILY_DIGEST_RUN_INTERVAL_MS;
/**
 * Digest rows inserted but never pushed (the function was killed between the
 * insert and the push) are pushed on a later pass while they are this fresh;
 * older ones are left alone so nothing stale reaches a lock screen.
 */
export const FAMILY_DIGEST_PUSH_RETRY_WINDOW_MS = 6 * 60 * 60_000;
/** Skip rows this young: a pass that just wrote them may still be pushing. */
const PUSH_RETRY_GRACE_MS = 2 * 60_000;
/** Unpushed rows recovered per pass. */
const PUSH_RETRY_BATCH = 500;
const DIGEST_DEDUPE_PREFIX = "circle:digest:";
/** Family circles read per batch (keeps `IN (…)` lists bounded). */
const CIRCLE_BATCH = 200;

export type FamilyDigestRunResult = {
  /** ISO week processed, or `null` when no digest is due right now. */
  weekKey: string | null;
  /** Parents that got a new inbox row this run (each also offered a push). */
  delivered: number;
  /** Family circles skipped for having nothing logged (or no eligible child). */
  quiet: number;
};

/**
 * D40 weekly family digest: each parent (owner / `parent` role, linked
 * account) of a family circle gets one inbox row + OS push per ISO week,
 * summarising the children's week as **counts only** ("28 of 35 Salah
 * logged") — no names, no per-child or per-prayer detail.
 *
 * - **When:** Friday 18:00 UTC until the end of that ISO week (the server
 *   stores no timezone). Driven without new infra by the existing surface-push
 *   cron (`POST /surface-push/internal/dispatch-due`, every 1–5 min), throttled
 *   to one pass per 15 min per process.
 * - **Idempotent:** the inbox row's `dedupeKey` (`circle:digest:<circleId>:<week>`)
 *   is unique per user, so a parent gets at most one digest per family per week
 *   even across instances; the push goes out only when this run wrote the row.
 * - **Who counts:** child profiles only, excluding consent-pending children
 *   (D34) and the under-7 "learning" band (no tracking expectations — the
 *   parent view shows no number for them either). Rest days are excluded.
 * - **Quiet weeks:** nothing logged ⇒ no row and no push.
 * - **Gating:** the push honours the master switch + `circleFamilyDigest`
 *   (`CirclePushService`); the inbox row is written either way, like D33 events.
 *   Guests never receive it (family circles need an account anyway).
 * - Best effort: failures are logged by class only and retried next tick.
 */
@Injectable()
export class FamilyDigestService {
  private readonly logger = new Logger(FamilyDigestService.name);
  private lastRunAt = 0;
  private running: Promise<FamilyDigestRunResult | null> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly push: CirclePushService,
    @Optional() private readonly cronRuns?: CronRunRecorder,
  ) {}

  /**
   * Throttled entry point for the cron tick. Never throws. First pushes any
   * digest row a killed pass inserted but never pushed, then (when due) runs
   * the weekly pass.
   */
  async maybeRun(now: Date = new Date()): Promise<void> {
    if (this.running || now.getTime() - this.lastRunAt < RUN_INTERVAL_MS) return;
    this.running = (async () => {
      // Another instance already ran this 15-minute window: skip without
      // consuming the local throttle, so the next window is still ours to try.
      const bucket = String(Math.floor(now.getTime() / RUN_INTERVAL_MS));
      if (!(await tryAcquireCronLock("family-digest", bucket, RUN_INTERVAL_MS))) return null;
      this.lastRunAt = now.getTime();
      return recordCronRun(this.cronRuns, "api:family-digest", async () => {
        await this.pushUnpushed(now);
        return this.run(now);
      });
    })();
    try {
      await this.running;
    } catch (error) {
      this.logger.warn(
        `family digest run failed: ${error instanceof Error ? error.name : "error"}`,
      );
    } finally {
      this.running = null;
    }
  }

  /** One full pass for the week due at `now` (unthrottled; used by tests). */
  async run(now: Date = new Date()): Promise<FamilyDigestRunResult> {
    const week = dueFamilyDigestWeek(now);
    const result: FamilyDigestRunResult = {
      weekKey: week?.weekKey ?? null,
      delivered: 0,
      quiet: 0,
    };
    if (!week) return result;

    const circles = await this.dataSource.getRepository(CircleEntity).find({
      where: { type: "family", deletedAt: IsNull() },
      select: { id: true },
      order: { id: "ASC" },
    });
    for (let i = 0; i < circles.length; i += CIRCLE_BATCH) {
      const batch = circles.slice(i, i + CIRCLE_BATCH).map((circle) => circle.id);
      const outcome = await this.runBatch(batch, week, now);
      result.delivered += outcome.delivered;
      result.quiet += outcome.quiet;
    }
    return result;
  }

  private async runBatch(
    circleIds: string[],
    week: FamilyDigestWeek,
    now: Date,
  ): Promise<{ delivered: number; quiet: number }> {
    const members = await this.dataSource.getRepository(CircleMemberEntity).find({
      where: { circleId: In(circleIds), leftAt: IsNull() },
      select: { circleId: true, memberId: true, memberKind: true, role: true },
    });

    // Parents still owed this week's digest (linked accounts only).
    const parentRows = members.filter(
      (m) => m.memberKind === "user" && (m.role === "owner" || m.role === "parent"),
    );
    if (!parentRows.length) return { delivered: 0, quiet: 0 };
    const linked = new Set(
      (
        await this.dataSource.getRepository(UserEntity).find({
          where: { id: In([...new Set(parentRows.map((m) => m.memberId))]), accountType: "user" },
          select: { id: true },
        })
      ).map((user) => user.id),
    );
    const keyByCircle = new Map(
      circleIds.map((id) => [id, familyDigestDedupeKey(id, week.weekKey)]),
    );
    const sent = await this.dataSource.getRepository(InAppNotificationEntity).find({
      where: {
        userId: In([...linked]),
        dedupeKey: In([...keyByCircle.values()]),
      },
      select: { userId: true, dedupeKey: true },
    });
    const already = new Set(sent.map((row) => `${row.userId}|${row.dedupeKey}`));
    const owed = new Map<string, string[]>();
    for (const parent of parentRows) {
      if (!linked.has(parent.memberId)) continue;
      if (already.has(`${parent.memberId}|${keyByCircle.get(parent.circleId)}`)) continue;
      const list = owed.get(parent.circleId) ?? [];
      list.push(parent.memberId);
      owed.set(parent.circleId, list);
    }
    if (!owed.size) return { delivered: 0, quiet: 0 };

    // Eligible children: consent re-confirmed (D34) and past the learning band.
    const childIds = members
      .filter((m) => m.memberKind === "child" && owed.has(m.circleId))
      .map((m) => m.memberId);
    const profiles = childIds.length
      ? await this.dataSource.getRepository(ChildProfileEntity).find({
          where: { id: In(childIds), consentTransferredAt: IsNull() },
          select: { id: true, circleId: true, birthYear: true },
        })
      : [];
    const childrenByCircle = new Map<string, string[]>();
    for (const child of profiles) {
      if (childAgeBand(child.birthYear, now) === "learning") continue;
      const list = childrenByCircle.get(child.circleId) ?? [];
      list.push(child.id);
      childrenByCircle.set(child.circleId, list);
    }
    const eligible = [...childrenByCircle.values()].flat();
    const signals = eligible.length
      ? await this.dataSource.getRepository(CircleDailySignalEntity).find({
          where: {
            circleId: In([...childrenByCircle.keys()]),
            memberId: In(eligible),
            date: Between(week.from, week.to),
            kind: In(["fard_status", "rest_day"]),
          },
          select: { circleId: true, memberId: true, date: true, kind: true, value: true },
        })
      : [];

    let delivered = 0;
    let quiet = 0;
    for (const [circleId, parents] of owed) {
      const children = childrenByCircle.get(circleId) ?? [];
      const counts = summarizeFamilyWeek(
        signals.filter((signal) => signal.circleId === circleId),
        children,
        week,
      );
      if (!children.length || !shouldSendFamilyDigest(counts)) {
        quiet += 1;
        continue;
      }
      const { fresh, error } = await this.writeInboxRows(circleId, parents, counts, week);
      delivered += fresh.length;
      // Push right after this circle's inserts, then stamp `pushedAt`. A kill
      // in between leaves the rows unstamped and a later pass pushes them
      // (`pushUnpushed`); the unique row is the dedupe, the stamp the receipt.
      if (fresh.length) {
        await this.push.deliverFamilyDigest(circleId, counts, fresh);
        await this.markPushed(
          { userId: In(fresh), dedupeKey: familyDigestDedupeKey(circleId, week.weekKey) },
          now,
        );
      }
      // An unexpected insert error stops the pass (logged by `maybeRun`) only
      // after the rows already written were pushed.
      if (error) throw error;
    }
    return { delivered, quiet };
  }

  /**
   * Push digest rows that were written but never pushed (`pushedAt` NULL,
   * inserted within {@link FAMILY_DIGEST_PUSH_RETRY_WINDOW_MS}), then stamp
   * them — so a restart or another instance never pushes a row twice once it
   * is stamped. Counts come from the row itself (no recomputation).
   */
  async pushUnpushed(now: Date = new Date()): Promise<number> {
    const repo = this.dataSource.getRepository(InAppNotificationEntity);
    const rows = await repo.find({
      where: {
        kind: "circle",
        dedupeKey: Like(`${DIGEST_DEDUPE_PREFIX}%`),
        pushedAt: IsNull(),
        createdAt: Between(
          new Date(now.getTime() - FAMILY_DIGEST_PUSH_RETRY_WINDOW_MS),
          new Date(now.getTime() - PUSH_RETRY_GRACE_MS),
        ),
      },
      select: { id: true, userId: true, routeData: true },
      order: { id: "ASC" },
      take: PUSH_RETRY_BATCH,
    });
    const groups = new Map<
      string,
      { circleId: string; counts: FamilyDigestCounts; rows: typeof rows }
    >();
    const unusable: number[] = [];
    for (const row of rows) {
      const data = row.routeData ?? {};
      const circleId = data.circleId;
      const prayed = data.prayed;
      const possible = data.possible;
      if (
        typeof circleId !== "string" ||
        typeof prayed !== "number" ||
        typeof possible !== "number"
      ) {
        unusable.push(row.id);
        continue;
      }
      const key = `${circleId}|${prayed}|${possible}`;
      const group = groups.get(key) ?? { circleId, counts: { prayed, possible }, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      await this.push.deliverFamilyDigest(
        group.circleId,
        group.counts,
        group.rows.map((row) => row.userId),
      );
      await this.markPushed({ id: In(group.rows.map((row) => row.id)) }, now);
    }
    // Never retry a row we can't rebuild the push for.
    if (unusable.length) await this.markPushed({ id: In(unusable) }, now);
    const pushed = rows.length - unusable.length;
    if (pushed)
      this.logger.log(`family digest: pushed ${pushed} rows a previous pass left unpushed`);
    return pushed;
  }

  private async markPushed(
    where: { id: ReturnType<typeof In> } | { userId: ReturnType<typeof In>; dedupeKey: string },
    now: Date,
  ): Promise<void> {
    await this.dataSource
      .getRepository(InAppNotificationEntity)
      .update({ ...where, pushedAt: IsNull() }, { pushedAt: now });
  }

  /**
   * One row per parent; the unique `(userId, dedupeKey)` index makes a
   * concurrent run's insert fail, and only parents whose row this run wrote
   * are pushed. Only that duplicate is expected: any other insert error stops
   * the loop and is returned (with the rows written so far) for the caller to
   * push and then raise.
   */
  private async writeInboxRows(
    circleId: string,
    parents: string[],
    counts: FamilyDigestCounts,
    week: FamilyDigestWeek,
  ): Promise<{ fresh: string[]; error: unknown }> {
    const repo = this.dataSource.getRepository(InAppNotificationEntity);
    const href = familyDigestHref(circleId);
    const copy = familyDigestPushCopy("en", counts);
    const fresh: string[] = [];
    for (const userId of parents) {
      try {
        await repo.insert({
          userId,
          kind: "circle",
          ...copy,
          // The app re-localizes by `event` with these counts (no names).
          routeData: {
            type: "circle",
            event: FAMILY_DIGEST_EVENT,
            circleId,
            prayed: counts.prayed,
            possible: counts.possible,
            href,
          },
          dedupeKey: familyDigestDedupeKey(circleId, week.weekKey),
        });
        fresh.push(userId);
      } catch (error) {
        // Already written by a concurrent run (unique dedupe index): expected.
        if (isUniqueViolation(error)) continue;
        this.logger.warn(
          `family digest inbox insert failed: ${error instanceof Error ? error.name : "error"}`,
        );
        return { fresh, error };
      }
    }
    return { fresh, error: null };
  }
}
