import { isValidExpoPushToken } from "@munib-tracker/surface-push-delivery";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, In, IsNull, Not, Repository } from "typeorm";
import { AuthService, hashDeviceId } from "../auth/auth.service";
import { assertWithinRateLimit, isRateLimited } from "../common/durable-rate-limit";
import type { EnvironmentVariables } from "../config/env.schema";
import { InAppNotificationEntity, PushTokenEntity } from "../database/entities";
import { isUniqueViolation } from "../database/unique-violation";
import { parseWebPushSubscriptionTarget } from "../surface-push/web-push-endpoint";
import type {
  EngageInAppNotificationDto,
  InAppNotificationDto,
  InAppNotificationListResponseDto,
  PushTokenResponseDto,
  RemovePushTokenDto,
  RemovePushTokenResponseDto,
  UnreadCountResponseDto,
  UpsertPushTokenDto,
  VapidPublicKeyResponseDto,
} from "./dto/notifications.dto";
import { normalizeIanaTimeZone } from "./time-zone";

const IN_APP_LIST_LIMIT = 100;
/**
 * Push-token registrations per account per hour (API-SEC-4). The app registers
 * on sign-in, app start and permission changes; this is far above that.
 */
export const PUSH_TOKEN_REGISTRATIONS_PER_HOUR = 60;
/**
 * Push tokens kept per account (API-SEC-4). One per device/browser; a new
 * device past the cap replaces the least recently registered token.
 */
export const MAX_PUSH_TOKENS_PER_USER = 10;
const HOUR_MS = 3_600_000;
/** How long a recorded open suppresses re-counting the same inbox row. */
const OPEN_DEDUPE_WINDOW_MS = 90 * 86_400_000;

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(InAppNotificationEntity)
    private readonly inAppRepository: Repository<InAppNotificationEntity>,
    @InjectRepository(PushTokenEntity)
    private readonly pushTokenRepository: Repository<PushTokenEntity>,
    private readonly authService: AuthService,
    private readonly configService: ConfigService<EnvironmentVariables, true>,
    private readonly dataSource: DataSource,
  ) {}

  getVapidPublicKey(): VapidPublicKeyResponseDto {
    const publicKey = this.configService.get("VAPID_PUBLIC_KEY", { infer: true }) ?? null;
    return { publicKey: publicKey?.trim() ? publicKey.trim() : null };
  }

  async upsertPushToken(
    accessToken: string,
    dto: UpsertPushTokenDto,
  ): Promise<PushTokenResponseDto> {
    const user = await this.requireAuthenticatedUser(accessToken);
    const token = this.normalizePushToken(dto);
    await assertWithinRateLimit(
      {
        key: `notifications:push-token:${user.userId}`,
        limit: PUSH_TOKEN_REGISTRATIONS_PER_HOUR,
        windowMs: HOUR_MS,
      },
      "Too many push token registrations",
    );
    const deviceId = dto.deviceId?.trim() || null;

    let row: PushTokenEntity;
    try {
      row = await this.savePushToken(user.userId, token, deviceId, dto);
    } catch (error) {
      // A concurrent registration of the same token (or device) won the
      // unique index; the retry finds and updates that row instead.
      if (!isUniqueViolation(error)) throw error;
      row = await this.savePushToken(user.userId, token, deviceId, dto);
    }

    return {
      id: row.id,
      token: row.token,
      platform: row.platform,
      // The row stores only the hash; echo back what the client sent.
      deviceId,
      locale: row.locale ?? null,
      clientPlatform: row.clientPlatform ?? null,
      timeZone: row.timeZone ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /**
   * API-SEC-4: Expo tokens must look like Expo tokens (they are sent to Expo
   * as-is); a web token is a Web Push subscription whose endpoint the broadcast
   * / circle senders POST to, so only well-formed subscriptions on a known push
   * service are accepted (SSRF).
   */
  private normalizePushToken(dto: UpsertPushTokenDto): string {
    if (dto.platform === "web") {
      if (!parseWebPushSubscriptionTarget(dto.token)) {
        throw new BadRequestException("Invalid Web Push subscription");
      }
      return dto.token;
    }
    const token = dto.token.trim();
    if (!isValidExpoPushToken(token)) {
      throw new BadRequestException("A valid Expo push token is required");
    }
    return token;
  }

  /**
   * One row per token (unique index): the token moves to the current account
   * (documented behaviour: after sign-out / account switch the previous user's
   * pushes stop landing on this device), and any other row of this account
   * holding it is dropped so the device never gets the same push twice.
   */
  private async savePushToken(
    userId: string,
    token: string,
    deviceId: string | null,
    dto: UpsertPushTokenDto,
  ): Promise<PushTokenEntity> {
    // The guest device id is a bearer credential (API-SEC-10): store only its
    // SHA-256, as `users.deviceIdHash` does. Rows written before the hash (the
    // migration backfills them) still match on the plaintext and are upgraded.
    const deviceIdHash = deviceId ? hashDeviceId(deviceId) : null;
    let row: PushTokenEntity | null = null;
    if (deviceId && deviceIdHash) {
      row =
        (await this.pushTokenRepository.findOne({ where: { userId, deviceId: deviceIdHash } })) ??
        (await this.pushTokenRepository.findOne({ where: { userId, deviceId } }));
    }
    if (!row) {
      row = await this.pushTokenRepository.findOne({ where: { userId, token } });
    }

    await this.pushTokenRepository.delete(
      row ? { token, id: Not(row.id) } : { token, userId: Not(userId) },
    );

    if (row) {
      if (row.token !== token) {
        // A pending receipt belongs to the old token; never prune the new one for it.
        row.expoTicketId = null;
        row.expoTicketAt = null;
      }
      row.token = token;
      row.deviceId = deviceIdHash;
      row.platform = dto.platform;
      row.locale = dto.locale ?? null;
      row.clientPlatform = dto.clientPlatform ?? null;
      // Set on every registration: old builds send none (NULL), and a device
      // that moved zones re-registers with the new one.
      row.timeZone = normalizeIanaTimeZone(dto.timeZone);
      return this.pushTokenRepository.save(row);
    }

    await this.evictOldestPushTokens(userId);
    return this.pushTokenRepository.save(
      this.pushTokenRepository.create({
        userId,
        token,
        deviceId: deviceIdHash,
        platform: dto.platform,
        locale: dto.locale ?? null,
        clientPlatform: dto.clientPlatform ?? null,
        timeZone: normalizeIanaTimeZone(dto.timeZone),
      }),
    );
  }

  /** Make room for one more token under {@link MAX_PUSH_TOKENS_PER_USER}. */
  private async evictOldestPushTokens(userId: string): Promise<void> {
    const rows = await this.pushTokenRepository.find({
      where: { userId },
      order: { updatedAt: "DESC", id: "DESC" },
      select: { id: true },
    });
    const evicted = rows.slice(MAX_PUSH_TOKENS_PER_USER - 1).map((row) => row.id);
    if (evicted.length) await this.pushTokenRepository.delete({ id: In(evicted) });
  }

  /**
   * Sign-out: removes this device's push token(s) from the caller's account so
   * the account's broadcasts and circle pushes stop reaching the device before
   * the session is revoked. Only the caller's own rows are touched.
   */
  async removePushToken(
    accessToken: string,
    dto: RemovePushTokenDto,
  ): Promise<RemovePushTokenResponseDto> {
    const user = await this.requireAuthenticatedUser(accessToken);
    const deviceId = dto.deviceId?.trim();
    const token = dto.token?.trim();
    if (!deviceId && !token) {
      throw new BadRequestException("deviceId or token is required");
    }
    let removed = 0;
    if (deviceId) {
      // Hashed rows, plus any legacy plaintext row not yet backfilled.
      removed +=
        (
          await this.pushTokenRepository.delete({
            userId: user.userId,
            deviceId: In([hashDeviceId(deviceId), deviceId]),
          })
        ).affected ?? 0;
    }
    if (token) {
      removed +=
        (await this.pushTokenRepository.delete({ userId: user.userId, token })).affected ?? 0;
    }
    return { removed };
  }

  async listInApp(accessToken: string): Promise<InAppNotificationListResponseDto> {
    const user = await this.requireLinkedUser(accessToken);
    const rows = await this.inAppRepository.find({
      where: { userId: user.userId },
      order: { createdAt: "DESC", id: "DESC" },
      take: IN_APP_LIST_LIMIT,
    });
    return { items: rows.map((row) => this.toInAppDto(row)) };
  }

  async unreadCount(accessToken: string): Promise<UnreadCountResponseDto> {
    const user = await this.requireLinkedUser(accessToken);
    const count = await this.inAppRepository.count({
      where: { userId: user.userId, readAt: IsNull() },
    });
    return { count };
  }

  async markRead(accessToken: string, id: number): Promise<InAppNotificationDto> {
    const user = await this.requireLinkedUser(accessToken);
    const row = await this.findOwned(user.userId, id);
    if (row.readAt == null) {
      row.readAt = new Date();
      await this.inAppRepository.save(row);
    }
    return this.toInAppDto(row);
  }

  async markAllRead(accessToken: string): Promise<UnreadCountResponseDto> {
    const user = await this.requireLinkedUser(accessToken);
    await this.inAppRepository.update(
      { userId: user.userId, readAt: IsNull() },
      { readAt: new Date() },
    );
    return { count: 0 };
  }

  async engage(
    accessToken: string,
    id: number,
    dto: EngageInAppNotificationDto,
  ): Promise<InAppNotificationDto> {
    const user = await this.requireLinkedUser(accessToken);
    const row = await this.findOwned(user.userId, id);
    const now = new Date();

    // Broadcast counters are per-recipient engagement, not per request: a
    // client replaying `engage` must not inflate them. A click counts once per
    // inbox row (first `clickedAt`). An open can't key off `readAt` (the app
    // marks the row read before reporting the open), so it is deduped per row
    // through the shared limiter.
    if (dto.action === "open") {
      if (row.readAt == null) {
        row.readAt = now;
      }
      if (row.broadcastId != null && (await this.isFirstOpen(user.userId, row.id))) {
        await this.incrementBroadcastCounter(row.broadcastId, "opened_count");
      }
    } else {
      const firstClick = row.clickedAt == null;
      if (firstClick) {
        row.clickedAt = now;
      }
      if (row.readAt == null) {
        row.readAt = now;
      }
      if (row.broadcastId != null && firstClick) {
        await this.incrementBroadcastCounter(row.broadcastId, "clicked_count");
      }
    }

    await this.inAppRepository.save(row);
    return this.toInAppDto(row);
  }

  private async isFirstOpen(userId: string, notificationId: number): Promise<boolean> {
    return !(await isRateLimited({
      key: `notifications:open:${userId}:${notificationId}`,
      limit: 1,
      windowMs: OPEN_DEDUPE_WINDOW_MS,
    }));
  }

  private async incrementBroadcastCounter(
    broadcastId: number,
    column: "opened_count" | "clicked_count",
  ): Promise<void> {
    const driver = this.dataSource.options.type;
    const placeholder = driver === "postgres" ? "$1" : "?";
    await this.dataSource.query(
      `UPDATE admin_broadcasts SET "${column}" = COALESCE("${column}", 0) + 1 WHERE id = ${placeholder}`,
      [broadcastId],
    );
  }

  private async findOwned(userId: string, id: number): Promise<InAppNotificationEntity> {
    const row = await this.inAppRepository.findOne({ where: { id, userId } });
    if (!row) {
      throw new NotFoundException("Notification not found");
    }
    return row;
  }

  private async requireAuthenticatedUser(accessToken: string) {
    if (!accessToken) {
      throw new UnauthorizedException("Missing bearer token");
    }
    return this.authService.getCurrentUser(accessToken);
  }

  private async requireLinkedUser(accessToken: string) {
    if (!accessToken) {
      throw new UnauthorizedException("Missing bearer token");
    }

    const user = await this.authService.getCurrentUser(accessToken);

    if (user.accountType === "guest") {
      throw new ForbiddenException({
        message: "In-app notifications require a linked account",
        code: "GUEST_NOT_ALLOWED",
      });
    }

    return user;
  }

  private toInAppDto(row: InAppNotificationEntity): InAppNotificationDto {
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      subtitle: row.subtitle ?? null,
      routeData: row.routeData ?? null,
      dedupeKey: row.dedupeKey ?? null,
      broadcastId: row.broadcastId ?? null,
      readAt: row.readAt?.toISOString() ?? null,
      clickedAt: row.clickedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
