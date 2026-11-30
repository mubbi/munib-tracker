import {
  CIRCLE_MEMBERSHIP_PUSH_TTL_SECONDS,
  CIRCLE_PUSH_TTL_SECONDS,
  type CircleEventRef,
  type CircleMembershipEventType,
  type CirclePushCopy,
  type CirclePushPrefs,
  circleEventHref,
  circleMembershipPushCopy,
  circlePushCopy,
  FAMILY_DIGEST_EVENT,
  FAMILY_DIGEST_PUSH_TTL_SECONDS,
  type FamilyDigestCounts,
  familyDigestHref,
  familyDigestPushCopy,
  isCircleMembershipPushEnabled,
  isCirclePushEnabled,
  isFamilyDigestPushEnabled,
} from "@munib-tracker/shared/circles/push";
import {
  createExpoVisiblePushSender,
  createWebVisiblePushSender,
  EXPO_RECEIPT_BATCH_SIZE,
  EXPO_RECEIPT_DELAY_MS,
  EXPO_RECEIPT_MAX_AGE_MS,
  type ExpoPushReceipt,
  fetchExpoPushReceipts,
  isDeviceNotRegisteredReceipt,
  type SurfaceSendResult,
  type VisiblePushItem,
  type VisiblePushSender,
} from "@munib-tracker/surface-push-delivery";
import { Inject, Injectable, Logger, Optional, type Provider } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, In, IsNull, LessThanOrEqual, Not } from "typeorm";
import type { EnvironmentVariables } from "../config/env.schema";
import { PushTokenEntity, SyncRecordEntity, UserEntity } from "../database/entities";

/** `push_tokens.platform` → visible sender. */
export type CirclePushSenders = Partial<Record<"expo" | "web", VisiblePushSender>>;

export const CIRCLE_PUSH_SENDERS = Symbol("CIRCLE_PUSH_SENDERS");

/** Expo receipt fetcher (overridable in tests; defaults to the real Expo endpoint). */
export type ExpoReceiptFetcher = (ticketIds: string[]) => Promise<Map<string, ExpoPushReceipt>>;
export const EXPO_RECEIPT_FETCHER = Symbol("EXPO_RECEIPT_FETCHER");

/** Expo always; Web Push only when VAPID keys are configured (same keys as surface-push). */
export function buildCirclePushSenders(
  config: ConfigService<EnvironmentVariables, true>,
): CirclePushSenders {
  const senders: CirclePushSenders = { expo: createExpoVisiblePushSender() };
  const publicKey = config.get("VAPID_PUBLIC_KEY", { infer: true })?.trim();
  const privateKey = config.get("VAPID_PRIVATE_KEY", { infer: true })?.trim();
  const subject =
    config.get("VAPID_SUBJECT", { infer: true })?.trim() || "mailto:support@munibtracker.app";
  if (publicKey && privateKey) {
    senders.web = createWebVisiblePushSender({ publicKey, privateKey, subject });
  }
  return senders;
}

export const CIRCLE_PUSH_PROVIDERS: Provider[] = [
  {
    provide: CIRCLE_PUSH_SENDERS,
    inject: [ConfigService],
    useFactory: buildCirclePushSenders,
  },
];

export type CirclePushOutcome = { sent: number; failed: number; skipped: number };

type SyncedPreferences = {
  locale?: string;
  notificationPrefs?: CirclePushPrefs;
};

/**
 * D33 OS push for circle events (Expo + Web Push), sent alongside the inbox
 * row by `CircleEventsService`, and the D40 weekly family digest
 * (`FamilyDigestService`).
 *
 * - **Gating:** the recipient's synced `preferences` record (`sync_records`,
 *   entity `preferences`) — the master switch plus the per-kind toggle. No
 *   synced record ⇒ allowed (a push token already implies OS permission).
 * - **Guests are skipped:** guest accounts can't sync preferences, so the
 *   server couldn't honour their toggles (they only join khatm groups and see
 *   progress by polling).
 * - **Copy:** fixed, content-free, localized per device from the locale the
 *   push token was registered with (else the synced UI locale, else English).
 * - **Privacy:** nothing user-written is sent or logged — logs carry the event
 *   type and counts only.
 */
@Injectable()
export class CirclePushService {
  private readonly logger = new Logger(CirclePushService.name);

  private readonly fetchReceipts: ExpoReceiptFetcher;

  constructor(
    private readonly dataSource: DataSource,
    @Inject(CIRCLE_PUSH_SENDERS) private readonly senders: CirclePushSenders,
    @Optional() @Inject(EXPO_RECEIPT_FETCHER) fetchReceipts?: ExpoReceiptFetcher,
  ) {
    this.fetchReceipts = fetchReceipts ?? ((ticketIds) => fetchExpoPushReceipts(ticketIds));
  }

  async deliver(event: CircleEventRef, userIds: readonly string[]): Promise<CirclePushOutcome> {
    const href = circleEventHref(event);
    return this.send(userIds, {
      label: event.type,
      enabled: (prefs) => isCirclePushEnabled(prefs, event.type),
      copy: (locale) => circlePushCopy(locale, event.type),
      tag: event.khatmId ? `circle:khatm:${event.khatmId}` : `circle:${event.circleId}`,
      ttlSeconds: CIRCLE_PUSH_TTL_SECONDS,
      data: {
        type: "circle",
        event: event.type,
        circleId: event.circleId,
        ...(event.khatmId ? { khatmId: event.khatmId } : {}),
        // Native taps read `route`; the PWA service worker reads `url`.
        route: href,
        url: href,
      },
    });
  }

  /**
   * D40 weekly family digest to parents: counts only (no names), gated by the
   * master switch + `circleFamilyDigest`. The push `data` carries ids and the
   * route only — the counts live in the visible copy and the inbox row.
   */
  async deliverFamilyDigest(
    circleId: string,
    counts: FamilyDigestCounts,
    userIds: readonly string[],
  ): Promise<CirclePushOutcome> {
    const href = familyDigestHref(circleId);
    return this.send(userIds, {
      label: FAMILY_DIGEST_EVENT,
      enabled: isFamilyDigestPushEnabled,
      copy: (locale) => familyDigestPushCopy(locale, counts),
      tag: `circle:digest:${circleId}`,
      ttlSeconds: FAMILY_DIGEST_PUSH_TTL_SECONDS,
      data: { type: "circle", event: FAMILY_DIGEST_EVENT, circleId, route: href, url: href },
    });
  }

  /**
   * Removal / role change / ownership events to the affected member only.
   * Content-free copy, master switch only (no per-kind toggle), ids and the
   * route in `data` — never the circle or member names.
   */
  async deliverMembershipEvent(
    type: CircleMembershipEventType,
    circleId: string,
    href: string,
    userIds: readonly string[],
  ): Promise<CirclePushOutcome> {
    return this.send(userIds, {
      label: type,
      enabled: isCircleMembershipPushEnabled,
      copy: (locale) => circleMembershipPushCopy(locale, type),
      tag: `circle:member:${circleId}`,
      ttlSeconds: CIRCLE_MEMBERSHIP_PUSH_TTL_SECONDS,
      data: { type: "circle", event: type, circleId, route: href, url: href },
    });
  }

  private async send(
    userIds: readonly string[],
    spec: {
      /** Event type, for logs only. */
      label: string;
      enabled: (prefs: CirclePushPrefs | undefined) => boolean;
      copy: (locale: string | null | undefined) => CirclePushCopy;
      tag: string;
      ttlSeconds: number;
      data: Record<string, string>;
    },
  ): Promise<CirclePushOutcome> {
    const outcome: CirclePushOutcome = { sent: 0, failed: 0, skipped: 0 };
    if (!userIds.length) return outcome;

    const linked = await this.dataSource.getRepository(UserEntity).find({
      where: { id: In([...userIds]), accountType: "user" },
      select: { id: true },
    });
    const prefsByUser = await this.syncedPreferences(linked.map((user) => user.id));
    const allowed = linked
      .map((user) => user.id)
      .filter((id) => spec.enabled(prefsByUser.get(id)?.notificationPrefs));
    outcome.skipped = userIds.length - allowed.length;
    if (!allowed.length) return outcome;

    const tokens = await this.dataSource.getRepository(PushTokenEntity).find({
      where: { userId: In(allowed) },
      select: { id: true, userId: true, token: true, platform: true, locale: true },
    });

    const byPlatform = new Map<"expo" | "web", { tokenId: number; item: VisiblePushItem }[]>();
    for (const row of tokens) {
      const platform = row.platform === "web" ? "web" : "expo";
      if (!this.senders[platform]) continue;
      const copy = spec.copy(row.locale ?? prefsByUser.get(row.userId)?.locale);
      const list = byPlatform.get(platform) ?? [];
      list.push({
        tokenId: row.id,
        item: {
          target: row.token,
          notification: { ...copy, tag: spec.tag, data: spec.data, ttlSeconds: spec.ttlSeconds },
        },
      });
      byPlatform.set(platform, list);
    }

    const invalid: number[] = [];
    const tickets: { tokenId: number; ticketId: string }[] = [];
    for (const [platform, entries] of byPlatform) {
      const sender = this.senders[platform] as VisiblePushSender;
      let results: SurfaceSendResult[];
      try {
        results = await sender.sendMany(entries.map((entry) => entry.item));
      } catch (error) {
        // JOB-7: class only — never tokens, endpoints or copy.
        this.logger.warn(
          `circle push ${spec.label}: ${platform} sender threw ${error instanceof Error ? error.name : typeof error}`,
        );
        results = entries.map(() => ({
          ok: false,
          reason: "send failed",
          retryable: true,
          invalidateToken: false,
        }));
      }
      results.forEach((result, index) => {
        if (result.ok) {
          outcome.sent += 1;
          const entry = entries[index];
          if (platform === "expo" && result.ticketId && entry) {
            tickets.push({ tokenId: entry.tokenId, ticketId: result.ticketId });
          }
          return;
        }
        outcome.failed += 1;
        const entry = entries[index];
        if (result.invalidateToken && entry) invalid.push(entry.tokenId);
      });
    }
    if (invalid.length) {
      await this.dataSource.getRepository(PushTokenEntity).delete({ id: In(invalid) });
    }
    await this.recordTickets(tickets);
    if (outcome.failed) {
      this.logger.warn(
        `circle push ${spec.label}: ${outcome.sent} sent, ${outcome.failed} failed, ${invalid.length} tokens removed`,
      );
    }
    return outcome;
  }

  /**
   * JOB-6: remember each token's latest Expo ticket so the cron receipt check
   * can prune tokens Expo later reports `DeviceNotRegistered` (that error
   * usually arrives in the receipt, not the ticket). Best effort.
   */
  private async recordTickets(tickets: { tokenId: number; ticketId: string }[]): Promise<void> {
    if (!tickets.length) return;
    const repo = this.dataSource.getRepository(PushTokenEntity);
    const at = new Date();
    try {
      for (const { tokenId, ticketId } of tickets) {
        await repo.update({ id: tokenId }, { expoTicketId: ticketId, expoTicketAt: at });
      }
    } catch (error) {
      this.logger.warn(
        `circle push tickets not recorded: ${error instanceof Error ? error.name : typeof error}`,
      );
    }
  }

  /**
   * JOB-6 receipt check, run from the surface-push cron tick: fetch receipts
   * for tickets at least {@link EXPO_RECEIPT_DELAY_MS} old, delete tokens
   * reported `DeviceNotRegistered`, clear the rest. A ticket is only acted on
   * while the row still carries it (a newer push or re-registration replaced
   * it otherwise). Tickets older than Expo's retention are dropped. Bounded per
   * tick; never throws.
   */
  async checkReceipts(now: Date = new Date()): Promise<{ checked: number; pruned: number }> {
    const result = { checked: 0, pruned: 0 };
    try {
      const repo = this.dataSource.getRepository(PushTokenEntity);
      const rows = await repo.find({
        where: {
          platform: "expo",
          expoTicketId: Not(IsNull()),
          expoTicketAt: LessThanOrEqual(new Date(now.getTime() - EXPO_RECEIPT_DELAY_MS)),
        },
        select: { id: true, expoTicketId: true, expoTicketAt: true },
        order: { expoTicketAt: "ASC" },
        take: EXPO_RECEIPT_BATCH_SIZE,
      });
      if (!rows.length) return result;

      const oldest = now.getTime() - EXPO_RECEIPT_MAX_AGE_MS;
      const clear = async (row: PushTokenEntity) =>
        repo.update(
          { id: row.id, expoTicketId: row.expoTicketId as string },
          { expoTicketId: null, expoTicketAt: null },
        );
      const fresh: PushTokenEntity[] = [];
      for (const row of rows) {
        if ((row.expoTicketAt?.getTime() ?? 0) < oldest) await clear(row);
        else fresh.push(row);
      }
      if (!fresh.length) return result;

      const receipts = await this.fetchReceipts(fresh.map((row) => row.expoTicketId as string));
      for (const row of fresh) {
        const receipt = receipts.get(row.expoTicketId as string);
        if (!receipt) continue; // Not ready yet: next tick.
        result.checked += 1;
        if (isDeviceNotRegisteredReceipt(receipt)) {
          const deleted = await repo.delete({
            id: row.id,
            expoTicketId: row.expoTicketId as string,
          });
          result.pruned += deleted.affected ?? 0;
        } else {
          await clear(row);
        }
      }
      if (result.pruned) {
        this.logger.log(
          `circle push receipts: ${result.checked} checked, ${result.pruned} tokens pruned`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `circle push receipt check failed: ${error instanceof Error ? error.name : typeof error}`,
      );
    }
    return result;
  }

  private async syncedPreferences(userIds: string[]): Promise<Map<string, SyncedPreferences>> {
    const map = new Map<string, SyncedPreferences>();
    if (!userIds.length) return map;
    const rows = await this.dataSource.getRepository(SyncRecordEntity).find({
      where: { userId: In(userIds), entity: "preferences", recordId: "preferences" },
      select: { userId: true, data: true, deletedAt: true },
    });
    for (const row of rows) {
      if (row.deletedAt || !row.data || typeof row.data !== "object") continue;
      const data = row.data as SyncedPreferences;
      map.set(row.userId, {
        locale: typeof data.locale === "string" ? data.locale : undefined,
        notificationPrefs:
          data.notificationPrefs && typeof data.notificationPrefs === "object"
            ? data.notificationPrefs
            : undefined,
      });
    }
    return map;
  }
}
