import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, type EntityManager, type FindOneOptions, In, Repository } from "typeorm";
import { purgeUserCircleData } from "../circles/circle-lifecycle";
import { AttachmentStorageService } from "../common/attachment-storage.service";
import { safeEqual } from "../common/cron-secret";
import type { EnvironmentVariables } from "../config/env.schema";
import {
  AppFeedbackEntity,
  AuthSessionEntity,
  ContentReportAttachmentEntity,
  ContentReportEntity,
  DeletedAccountEntity,
  InAppNotificationEntity,
  LiveActivityPushJobEntity,
  LiveActivityPushTokenEntity,
  OssContentDownloadFailureEntity,
  PushTokenEntity,
  SurfacePushJobEntity,
  SurfacePushRegistrationEntity,
  SyncRecordEntity,
  UserEntity,
  UserMediaEntity,
} from "../database/entities";
import { isUniqueViolation } from "../database/unique-violation";
import { buildTombstoneEmail, isTombstoneValue } from "./account-tombstone";
import {
  authRateLimitExceeded,
  isAuthDeleteAccountRateLimited,
  isAuthGuestCreateRateLimited,
  isAuthGuestRateLimited,
  isAuthOAuthRateLimited,
  isAuthRefreshRateLimited,
  isAuthResetAppDataRateLimited,
  isAuthTvPairClaimRateLimited,
  isAuthTvPairCreateRateLimited,
  isAuthTvPairPollRateLimited,
} from "./auth-rate-limit";
import { type ClientAppInfo, NO_CLIENT_APP_INFO, sessionClientStamp } from "./client-app-info";
import type {
  AuthProvider,
  AuthSessionResponseDto,
  AuthUserResponseDto,
  DeleteAccountDto,
  GuestSessionDto,
  LinkAccountDto,
  OAuthCallbackDto,
  ResetAppDataDto,
  ResetAppDataResponseDto,
  TvPairingCreateResponseDto,
  TvPairingStatusResponseDto,
} from "./dto/auth.dto";
import { DISPLAY_NAME_MAX_LENGTH } from "./dto/auth.dto";
import { type OAuthProfile, OAuthProviderService } from "./oauth-provider.service";
import { assertRedirectUriAllowed } from "./oauth-redirect-allowlist";
import { TokenService } from "./token.service";
import {
  formatTvPairingCode,
  generateTvPairingCode,
  generateTvPollSecret,
  hashTvPollSecret,
  loadTvPairing,
  normalizeTvPairingCode,
  releaseTvPairingClaim,
  reserveTvPairingClaim,
  saveTvPairing,
  TV_PAIRING_READY_TTL_MS,
  TV_PAIRING_TTL_MS,
  takeTvPairing,
  tvPollSecretMatches,
} from "./tv-pairing-store";

/** Client-supplied device ids must be high-entropy; reject empty / trivial values. */
const MIN_DEVICE_ID_LENGTH = 16;

/** Refresh tokens minted before at-rest hashing were bare `randomUUID()` values. */
const LEGACY_REFRESH_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 256-bit opaque refresh secret handed to the client (never stored as-is). */
export function mintRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Session-bound refresh token: `<sessionId>.<256-bit secret>.<HMAC>`. Still
 * opaque to clients. The MAC proves the server once issued this exact token for
 * that session, so a token that is neither the session's current one nor its
 * immediate predecessor can be recognised as reuse however many rotations ago
 * it was replaced - without keeping a history of old tokens.
 */
const SESSION_REFRESH_TOKEN_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/;

function refreshTokenMac(macKey: Buffer, sessionId: string, secret: string): string {
  return createHmac("sha256", macKey).update(`${sessionId}.${secret}`, "utf8").digest("base64url");
}

export function mintSessionRefreshToken(macKey: Buffer, sessionId: string): string {
  const secret = mintRefreshToken();
  return `${sessionId}.${secret}.${refreshTokenMac(macKey, sessionId, secret)}`;
}

/** Session id named by a refresh token, without checking its MAC. */
export function refreshTokenSessionId(token: string): string | null {
  return SESSION_REFRESH_TOKEN_RE.exec(token)?.[1] ?? null;
}

/** Session id of a token this server genuinely issued (MAC verified), else `null`. */
export function verifiedRefreshTokenSessionId(macKey: Buffer, token: string): string | null {
  const match = SESSION_REFRESH_TOKEN_RE.exec(token);
  if (!match) return null;
  const [, sessionId, secret, mac] = match as unknown as [string, string, string, string];
  return safeEqual(mac, refreshTokenMac(macKey, sessionId, secret)) ? sessionId : null;
}

/**
 * At-rest form of a refresh token: SHA-256 hex (64 chars, fits the existing
 * `varchar(64)` column). A database read (backup, admin console, SQL bug) then
 * no longer yields usable refresh secrets.
 */
export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Stored values that may match a presented refresh token: its hash, plus - only
 * for UUID-shaped tokens issued before hashing - the legacy plaintext row. A
 * stored 64-hex hash never matches the UUID shape, so presenting a leaked hash
 * as a token cannot satisfy the legacy branch.
 */
export function refreshTokenLookupValues(token: string): string[] {
  const values = [hashRefreshToken(token)];
  if (LEGACY_REFRESH_TOKEN_RE.test(token)) values.push(token);
  return values;
}

/**
 * How long the token a session just rotated away from is still honoured. A
 * client whose refresh response was lost (dropped connection, app killed
 * mid-request) retries with the old token; inside this window it receives the
 * same rotated token again instead of being signed out. Outside it, presenting
 * a rotated-out token means two parties hold the same credential, so the
 * session is revoked.
 */
export const REFRESH_REUSE_GRACE_MS = 60_000;

/** At-rest form of a guest device id (a bearer credential for that guest). */
export function hashDeviceId(deviceId: string): string {
  return createHash("sha256").update(deviceId, "utf8").digest("hex");
}

function graceKey(previousToken: string): Buffer {
  return createHash("sha256").update(`refresh-grace:${previousToken}`, "utf8").digest();
}

/**
 * Seals the newly minted refresh token under a key derived from the token it
 * replaces. Only someone presenting that previous token can open it, so the
 * stored value is useless to a database reader. Format: `iv.tag.ciphertext`.
 */
export function sealRotatedToken(previousToken: string, nextToken: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", graceKey(previousToken), iv);
  const encrypted = Buffer.concat([cipher.update(nextToken, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

/** Opens a value from {@link sealRotatedToken}; `null` when it does not match. */
export function openRotatedToken(previousToken: string, sealed: string): string | null {
  const [iv, tag, encrypted] = sealed.split(".");
  if (!iv || !tag || !encrypted) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      graceKey(previousToken),
      Buffer.from(iv, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Serializes guest creation for one device id until the surrounding transaction
 * ends (Postgres transaction-scoped advisory lock). No-op elsewhere: SQLite
 * (tests) runs one write transaction at a time.
 */
export async function lockGuestDeviceCreation(
  manager: EntityManager,
  deviceIdHash: string,
): Promise<void> {
  if (manager.connection.options.type !== "postgres") return;
  await manager.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `guest-device:${deviceIdHash}`,
  ]);
}

/**
 * The guest a device id resumes. Deterministic when legacy duplicate rows share
 * the hash: always the oldest, so a device never flips between accounts.
 */
export function guestByDeviceIdHash(deviceIdHash: string): FindOneOptions<UserEntity> {
  return {
    where: { deviceIdHash, accountType: "guest" },
    order: { createdAt: "ASC", id: "ASC" },
  };
}

/** `users.displayName` is `varchar(120)`; provider-supplied names are clamped to fit. */
function clampDisplayName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, DISPLAY_NAME_MAX_LENGTH) : null;
}

/**
 * Deletes every server-side push surface bound to `userId`: ActivityKit tokens
 * (encrypted APNs tokens) and Expo / Web Push surface registrations, each with
 * its scheduled jobs. Jobs are deleted explicitly rather than relying on the FK
 * cascade so the purge is complete on every driver.
 */
export async function purgeUserPushSurfaces(manager: EntityManager, userId: string): Promise<void> {
  const activityTokenIds = (
    await manager.find(LiveActivityPushTokenEntity, { where: { userId }, select: { id: true } })
  ).map((row) => row.id);
  if (activityTokenIds.length) {
    await manager.delete(LiveActivityPushJobEntity, { activityTokenId: In(activityTokenIds) });
    await manager.delete(LiveActivityPushTokenEntity, { id: In(activityTokenIds) });
  }
  const registrationIds = (
    await manager.find(SurfacePushRegistrationEntity, { where: { userId }, select: { id: true } })
  ).map((row) => row.id);
  if (registrationIds.length) {
    await manager.delete(SurfacePushJobEntity, { registrationId: In(registrationIds) });
    await manager.delete(SurfacePushRegistrationEntity, { id: In(registrationIds) });
  }
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
    @InjectRepository(AuthSessionEntity)
    private readonly sessionsRepository: Repository<AuthSessionEntity>,
    private readonly configService: ConfigService<EnvironmentVariables, true>,
    private readonly tokenService: TokenService,
    private readonly oauthProvider: OAuthProviderService,
    private readonly dataSource: DataSource,
    private readonly attachmentStorage: AttachmentStorageService,
  ) {}

  async createGuestSession(
    dto: GuestSessionDto,
    clientIp = "unknown",
  ): Promise<AuthSessionResponseDto> {
    const deviceId = dto.deviceId?.trim() || undefined;
    if (deviceId != null && deviceId.length < MIN_DEVICE_ID_LENGTH) {
      throw new BadRequestException("deviceId is too short");
    }

    const deviceIdHash = deviceId ? hashDeviceId(deviceId) : undefined;
    // The limiter key lands in Redis: use the hash there too, never the credential.
    const rateKey = deviceIdHash ? `device:${deviceIdHash}` : `ip:${clientIp}`;
    if (await isAuthGuestRateLimited(rateKey)) {
      throw await authRateLimitExceeded("guest", rateKey, "Too many guest session requests");
    }

    if (deviceId && deviceIdHash) {
      const existingUser = await this.findGuestByDeviceIdHash(deviceIdHash);
      if (existingUser) {
        return this.issueSession(existingUser);
      }
    }

    // New accounts are also capped per IP so rotating random deviceIds (each a
    // fresh `device:` bucket above) cannot mint unlimited accounts.
    if (await isAuthGuestCreateRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "guest-create",
        `ip:${clientIp}`,
        "Too many guest session requests",
      );
    }

    const user = await this.createGuestUser(deviceIdHash);
    return this.issueSession(user);
  }

  /**
   * Inserts a guest row - or, when a concurrent request for the same device id
   * won the race, returns that request's row. Creation is serialized per
   * `deviceIdHash` (Postgres advisory lock) and re-checked under the lock, so a
   * retried or doubled first launch cannot fork one device into two accounts.
   * `deviceIdHash` is not unique in the schema (legacy duplicates may exist), so
   * the lock - not an index - is what keeps new rows single.
   */
  private async createGuestUser(deviceIdHash: string | undefined): Promise<UserEntity> {
    // Always server-mint the user id — never use client deviceId as primary key.
    const build = (manager: EntityManager) =>
      manager.create(UserEntity, {
        id: randomUUID(),
        accountType: "guest",
        // Hash only: the plaintext device id is no longer written for new rows.
        deviceId: null,
        deviceIdHash: deviceIdHash ?? null,
      });
    if (!deviceIdHash) {
      return this.usersRepository.save(build(this.usersRepository.manager));
    }
    return this.dataSource.transaction(async (manager) => {
      await lockGuestDeviceCreation(manager, deviceIdHash);
      const existing = await manager.findOne(UserEntity, guestByDeviceIdHash(deviceIdHash));
      return existing ?? manager.save(build(manager));
    });
  }

  /**
   * Start a TV companion pairing session (QR / short code).
   *
   * Clients that send `pollSecret: true` get a high-entropy poll secret back.
   * The TV keeps it in memory and never displays it; only a poll presenting it
   * can collect the session, so the on-screen code stops being a credential
   * (RFC 8628 `device_code` vs `user_code`). Older TV builds send no body and
   * keep the code-only flow.
   */
  async createTvPairing(
    clientIp = "unknown",
    options: { pollSecret?: boolean } = {},
  ): Promise<TvPairingCreateResponseDto> {
    if (await isAuthTvPairCreateRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "tv-pair-create",
        `ip:${clientIp}`,
        "Too many TV pairing requests",
      );
    }
    // Code-only pairings are disabled: the on-screen code would be the
    // credential. A TV build that predates poll secrets gets 410 here, which it
    // shows as its "couldn't start TV sign-in / Try again" state.
    if (options.pollSecret !== true && !this.legacyTvPairingEnabled()) {
      throw new GoneException("TV sign-in needs an app update on this TV");
    }

    let code = generateTvPairingCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await loadTvPairing(code);
      if (!existing) break;
      code = generateTvPairingCode();
    }

    const createdAt = Date.now();
    const pollSecret = options.pollSecret === true ? generateTvPollSecret() : undefined;
    await saveTvPairing(code, {
      status: "pending",
      createdAt,
      ...(pollSecret ? { pollSecretHash: hashTvPollSecret(pollSecret) } : {}),
    });

    // Product app origin for companion deep links (HTTPS App Link + path).
    const claimUrl = `https://my.munibtracker.app/tv-pair?code=${encodeURIComponent(code)}`;

    return {
      code,
      displayCode: formatTvPairingCode(code),
      expiresAt: createdAt + TV_PAIRING_TTL_MS,
      claimUrl,
      ...(pollSecret ? { pollSecret } : {}),
    };
  }

  /**
   * Poll pairing status from the TV. Consumes a ready session (one-shot).
   *
   * `pollSecret` is `undefined` on the legacy code-only route. A pairing that
   * was created with a secret answers `expired` to any poll that does not
   * present the matching one - without consuming it, so someone who merely saw
   * the code on screen can neither read nor burn the session.
   */
  async pollTvPairing(
    code: string,
    clientIp = "unknown",
    pollSecret?: string,
  ): Promise<TvPairingStatusResponseDto> {
    if (await isAuthTvPairPollRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "tv-pair-poll",
        `ip:${clientIp}`,
        "Too many TV pairing polls",
      );
    }

    // The code-only route never reads the store while the legacy flow is off:
    // it cannot collect - or even observe - any pairing. `expired` is the
    // answer older TV builds already handle ("This code expired").
    if (pollSecret === undefined && !this.legacyTvPairingEnabled()) {
      return { status: "expired" };
    }

    const normalized = normalizeTvPairingCode(code);
    if (!normalized) {
      return { status: "expired" };
    }

    const record = await loadTvPairing(normalized);
    if (!record || !tvPollSecretMatches(record, pollSecret)) {
      return { status: "expired" };
    }
    if (record.status === "pending") {
      return { status: "pending" };
    }

    // Atomic take: with two concurrent polls exactly one receives the session.
    const taken = await takeTvPairing(normalized);
    if (taken?.status !== "ready" || !tvPollSecretMatches(taken, pollSecret)) {
      return { status: "expired" };
    }
    return { status: "ready", session: taken.session };
  }

  /**
   * Phone claims a TV pairing after the user is signed in.
   * Issues a fresh session for the TV (does not share the phone refresh token).
   */
  async claimTvPairing(accessToken: string, code: string, clientIp = "unknown"): Promise<void> {
    if (await isAuthTvPairClaimRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "tv-pair-claim",
        `ip:${clientIp}`,
        "Too many TV pairing claims",
      );
    }

    const { user } = await this.getSessionByAccessToken(accessToken);
    if (user.accountType !== "user") {
      throw new BadRequestException("Sign in with a linked account on your phone first");
    }

    const normalized = normalizeTvPairingCode(code);
    if (!normalized) {
      throw new BadRequestException("Invalid pairing code");
    }

    const record = await loadTvPairing(normalized);
    if (!record) {
      throw new BadRequestException("Pairing code expired or not found");
    }
    if (record.status === "ready") {
      throw new BadRequestException("Pairing code already claimed");
    }
    // Never mint a session for a pairing nobody can prove ownership of: without
    // a poll secret, whoever knows the code collects it.
    if (!record.pollSecretHash && !this.legacyTvPairingEnabled()) {
      throw new BadRequestException("This TV needs an app update before it can be paired");
    }

    const remainingMs = record.createdAt + TV_PAIRING_TTL_MS - Date.now();
    // Pending → claimed is a compare-and-set: of two phones claiming at once,
    // exactly one wins and only the winner mints a session (the loser would
    // otherwise leave an orphaned live session behind, or overwrite the
    // winner's). The loser gets the same answer as a claim after the fact.
    if (!(await reserveTvPairingClaim(normalized, remainingMs))) {
      throw new BadRequestException("Pairing code already claimed");
    }

    try {
      // The session is the TV's: this request carries the phone's X-App-Version /
      // X-App-Platform, so record no build (the TV's first refresh stamps its own).
      const session = await this.issueSession(user, NO_CLIENT_APP_INFO);
      // The ready record carries live tokens: keep it only for the TV's next few
      // polls, and never past the pairing's own expiry.
      await saveTvPairing(
        normalized,
        {
          status: "ready",
          createdAt: record.createdAt,
          session,
          ...(record.pollSecretHash ? { pollSecretHash: record.pollSecretHash } : {}),
        },
        Math.max(1000, Math.min(TV_PAIRING_READY_TTL_MS, remainingMs)),
      );
    } catch (error) {
      // Nothing was handed to the TV: let the pairing be claimed again.
      await releaseTvPairingClaim(normalized);
      throw error;
    }
  }

  async completeOAuth(
    provider: AuthProvider,
    dto: OAuthCallbackDto,
    clientIp = "unknown",
  ): Promise<AuthSessionResponseDto> {
    if (await isAuthOAuthRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded("oauth", `ip:${clientIp}`, "Too many OAuth attempts");
    }
    this.assertLegacyRedirectUriAllowed(dto.redirectUri);
    const profile = await this.oauthProvider.exchange(provider, dto);
    if (dto.displayName?.trim()) {
      profile.displayName = dto.displayName.trim();
    }
    return this.completeOAuthFromProfile(provider, profile);
  }

  /** Upsert provider user + issue session (used by dedicated Google/Apple routes). */
  async completeOAuthFromProfile(
    provider: AuthProvider,
    profile: OAuthProfile,
  ): Promise<AuthSessionResponseDto> {
    const user = await this.upsertProviderUser(provider, profile);
    return this.issueSession(user);
  }

  async linkGuestAccount(
    accessToken: string,
    dto: LinkAccountDto,
    clientIp = "unknown",
  ): Promise<AuthSessionResponseDto> {
    // Same budget as sign-in: each call is an outbound provider exchange.
    if (await isAuthOAuthRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded("oauth", `ip:${clientIp}`, "Too many OAuth attempts");
    }
    const { user } = await this.getSessionByAccessToken(accessToken);

    if (user.accountType !== "guest") {
      throw new BadRequestException("Only guest accounts can be linked");
    }

    this.assertLegacyRedirectUriAllowed(dto.redirectUri);
    const profile = await this.oauthProvider.exchange(dto.provider, dto);
    if (dto.displayName?.trim()) {
      profile.displayName = dto.displayName.trim();
    }

    // If this provider identity already belongs to another user, do not attach it
    // to the guest (that would collide). The OAuth credential is already verified,
    // so sign into the existing account instead — same outcome as a normal sign-in,
    // and required for single-use auth codes that cannot be exchanged again.
    const findOwner = () =>
      this.usersRepository.findOne({
        where: { provider: dto.provider, providerAccountId: profile.providerAccountId },
      });
    const existing = await findOwner();
    if (existing && existing.id !== user.id) {
      return this.signIntoExistingIdentity(existing, profile);
    }

    user.accountType = "user";
    user.provider = dto.provider;
    user.providerAccountId = profile.providerAccountId;
    user.email = profile.email ?? user.email ?? null;
    user.displayName = clampDisplayName(profile.displayName) ?? user.displayName ?? null;
    try {
      await this.usersRepository.save(user);
    } catch (error) {
      // A concurrent first sign-in created this identity after the lookup above
      // (unique `provider` + `providerAccountId`): sign into that account.
      if (!isUniqueViolation(error)) throw error;
      const winner = await findOwner();
      if (!winner || winner.id === user.id) throw error;
      return this.signIntoExistingIdentity(winner, profile);
    }

    // Invalidate every existing session for the upgraded user, then issue a fresh one.
    await this.sessionsRepository.delete({ userId: user.id });
    return this.issueSession(user);
  }

  async refreshSession(
    refreshToken: string,
    clientIp = "unknown",
  ): Promise<AuthSessionResponseDto> {
    if (await isAuthRefreshRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded("refresh", `ip:${clientIp}`, "Too many refresh attempts");
    }
    const now = new Date();
    const presented = refreshTokenLookupValues(refreshToken);
    const presentedHash = hashRefreshToken(refreshToken);
    // The next token is bound to the session id. A session-bound token names it;
    // tokens issued before that format need one lookup. (An unauthentic prefix is
    // harmless: the UPDATE below only matches a token this server stored.)
    const sessionId =
      refreshTokenSessionId(refreshToken) ??
      (
        await this.sessionsRepository.findOne({
          where: { refreshToken: In(presented) },
          select: { id: true },
        })
      )?.id;
    const nextToken = sessionId
      ? mintSessionRefreshToken(this.refreshTokenMacKey(), sessionId)
      : mintRefreshToken();
    const nextTokenHash = hashRefreshToken(nextToken);
    const nextExpiry = this.refreshExpiry();

    // Atomically claim-and-rotate: a single conditional UPDATE guarded on the
    // presented token still being valid. Two concurrent requests with the same
    // token race on this row; exactly one flips it, the loser sees affected === 0
    // and falls into the rotated-out handling below. This closes the
    // read-modify-write window. The row also remembers (hashed) the token it
    // rotated away from, for reuse detection.
    const result = await this.sessionsRepository
      .createQueryBuilder()
      .update(AuthSessionEntity)
      .set({
        refreshToken: nextTokenHash,
        refreshExpiresAt: nextExpiry,
        previousRefreshToken: presentedHash,
        rotatedAt: now,
        rotatedTokenSealed: sealRotatedToken(refreshToken, nextToken),
        ...sessionClientStamp(now),
      })
      .where("refreshToken IN (:...presented)", { presented })
      .andWhere("refreshExpiresAt > :now", { now })
      .execute();

    if (!result.affected) {
      const retried = await this.resolveRotatedOutToken(refreshToken, presentedHash, now);
      if (retried) return retried;
      // An unknown or expired token. If a matching-but-expired session lingers,
      // delete it so a stale row can't be probed again.
      await this.sessionsRepository.delete({ refreshToken: In(presented) });
      throw new UnauthorizedException("Invalid or expired refresh token");
    }

    const session = await this.sessionsRepository.findOne({
      where: { refreshToken: nextTokenHash },
      relations: { user: true },
    });
    if (!session?.user) {
      throw new UnauthorizedException("Invalid refresh token");
    }

    const access = this.tokenService.signAccessToken(session.user.id, session.id);
    return this.toSessionResponse(session.user, access, nextToken);
  }

  /**
   * Handles a refresh token that a session has already rotated away from.
   *
   * - Inside {@link REFRESH_REUSE_GRACE_MS}: a retry of a refresh whose response
   *   was lost (or the loser of two concurrent refreshes). The caller receives
   *   the *same* rotated token again - no second rotation, so whichever response
   *   the client keeps is valid.
   * - Outside it: the token was superseded long ago, so two parties hold the
   *   same credential. Revoke the session; both must sign in again.
   *
   * A session-bound token that is older still (the session has rotated more
   * than once since) is recognised by its MAC and treated the same way.
   *
   * Returns `null` when the token is unknown, or is the current one but expired.
   */
  private async resolveRotatedOutToken(
    refreshToken: string,
    presentedHash: string,
    now: Date,
  ): Promise<AuthSessionResponseDto | null> {
    const session = await this.sessionsRepository.findOne({
      where: { previousRefreshToken: presentedHash },
      relations: { user: true },
    });
    if (!session) {
      const sessionId = verifiedRefreshTokenSessionId(this.refreshTokenMacKey(), refreshToken);
      const stale = sessionId
        ? await this.sessionsRepository.findOne({ where: { id: sessionId } })
        : null;
      // No such session any more, or this is its current token (merely expired).
      if (!stale || stale.refreshToken === presentedHash) return null;
      return this.revokeReusedSession(stale);
    }

    const rotatedAtMs = session.rotatedAt ? new Date(session.rotatedAt).getTime() : 0;
    const withinGrace = now.getTime() - rotatedAtMs <= REFRESH_REUSE_GRACE_MS;
    const current =
      withinGrace && session.rotatedTokenSealed && session.user
        ? openRotatedToken(refreshToken, session.rotatedTokenSealed)
        : null;

    if (
      current &&
      hashRefreshToken(current) === session.refreshToken &&
      new Date(session.refreshExpiresAt).getTime() > now.getTime()
    ) {
      const access = this.tokenService.signAccessToken(session.user.id, session.id);
      return this.toSessionResponse(session.user, access, current);
    }

    return this.revokeReusedSession(session);
  }

  /** `AUTH_TV_LEGACY_PAIRING` escape hatch (default off) for code-only TV pairing. */
  private legacyTvPairingEnabled(): boolean {
    return this.configService.get("AUTH_TV_LEGACY_PAIRING", { infer: true }) === true;
  }

  /** Reuse of a rotated-out refresh token: end the session for every holder. */
  private async revokeReusedSession(session: AuthSessionEntity): Promise<never> {
    // Ids only - never token material.
    this.logger.warn(
      `Refresh token reuse detected; revoking session ${session.id} (user ${session.userId})`,
    );
    await this.sessionsRepository.delete({ id: session.id });
    throw new UnauthorizedException("Invalid or expired refresh token");
  }

  /** HMAC key for session-bound refresh tokens (dedicated purpose string). */
  private refreshTokenMacKey(): Buffer {
    const secret = this.configService.get("JWT_SECRET", { infer: true });
    return createHash("sha256").update(`refresh-token-mac:${secret}`, "utf8").digest();
  }

  async getCurrentUser(accessToken: string): Promise<AuthUserResponseDto> {
    const { user } = await this.getSessionByAccessToken(accessToken);
    return this.toUserResponse(user);
  }

  async revokeSession(accessToken: string): Promise<void> {
    const { session } = await this.getSessionByAccessToken(accessToken);
    await this.sessionsRepository.delete({ id: session.id });
  }

  /**
   * "Sign out everywhere": revokes every session of the caller's account -
   * other phones, browsers and paired TVs included. Returns how many were ended.
   */
  async revokeAllSessions(accessToken: string): Promise<number> {
    const { user } = await this.getSessionByAccessToken(accessToken);
    const result = await this.sessionsRepository.delete({ userId: user.id });
    return result.affected ?? 0;
  }

  /**
   * Best-effort logout by refresh token (web cookie sessions whose access cookie
   * already expired). Unknown / rotated-out tokens are a silent no-op.
   */
  async revokeSessionByRefreshToken(refreshToken: string): Promise<void> {
    const token = refreshToken.trim();
    if (!token) return;
    await this.sessionsRepository.delete({ refreshToken: In(refreshTokenLookupValues(token)) });
  }

  /**
   * Closes the authenticated user's account: records closure metadata, purges
   * Cloudinary/disk blobs (custom-adhkar media + report attachments), wipes
   * user-owned rows, revokes every session, and tombstones the identity so the
   * same OAuth provider or email can register a fresh account. The `users` row
   * is retained (with prefixed email) for analytics linkage — not a hard delete.
   */
  async deleteAccount(
    accessToken: string,
    dto: DeleteAccountDto,
    clientIp = "unknown",
  ): Promise<void> {
    if (await isAuthDeleteAccountRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "delete-account",
        `ip:${clientIp}`,
        "Too many delete account requests",
      );
    }

    // getSessionByAccessToken already rejects closed (tombstoned) accounts.
    const { user } = await this.getSessionByAccessToken(accessToken);
    const userId = user.id;

    const reportIds = (
      await this.dataSource
        .getRepository(ContentReportEntity)
        .find({ where: { userId }, select: { id: true } })
    ).map((report) => report.id);

    const attachmentPaths = reportIds.length
      ? (
          await this.dataSource
            .getRepository(ContentReportAttachmentEntity)
            .find({ where: { reportId: In(reportIds) }, select: { storagePath: true } })
        ).map((attachment) => attachment.storagePath)
      : [];

    const userMedia = await this.dataSource
      .getRepository(UserMediaEntity)
      .find({ where: { userId }, select: { id: true, storagePath: true } });
    const userMediaPaths = userMedia.map((media) => media.storagePath);

    // Purge blobs before the DB transaction so Cloudinary/disk cleanup always
    // has the storage paths even if the transaction later fails mid-way.
    await this.purgeAccountBlobStorage({
      userId,
      reportAttachmentPaths: attachmentPaths,
      userMediaPaths,
    });

    const primaryReason = dto.primaryReason;
    const details = dto.details?.trim().slice(0, 500) || null;

    await this.dataSource.transaction(async (manager) => {
      await manager.save(
        manager.create(DeletedAccountEntity, {
          formerUserId: userId,
          primaryReason,
          details,
          accountCreatedAt: user.createdAt ?? null,
        }),
      );

      if (reportIds.length) {
        await manager.delete(ContentReportAttachmentEntity, { reportId: In(reportIds) });
      }
      await manager.delete(ContentReportEntity, { userId });
      if (userMedia.length) {
        await manager.delete(UserMediaEntity, { userId });
      }
      await manager.delete(SyncRecordEntity, { userId });
      await manager.delete(AppFeedbackEntity, { userId });
      await manager.delete(OssContentDownloadFailureEntity, { userId });
      await manager.delete(InAppNotificationEntity, { userId });
      await manager.delete(PushTokenEntity, { userId });
      // Live Activity (APNs) tokens + Android/Web surface-push registrations and
      // their scheduled jobs. The `users` row is kept (tombstoned), so the FK
      // cascades never fire — without this the device kept receiving phase pushes
      // after the account was closed (the client's own DELETE runs after the
      // session is already revoked and fails).
      await purgeUserPushSurfaces(manager, userId);
      // Circles: hand over / dissolve owned circles, transfer consented child
      // profiles to a co-parent with consent pending (D34) or delete them, and
      // remove memberships, signals, nudges and invites (docs/CIRCLES.md).
      await purgeUserCircleData(manager, userId);
      await manager.delete(AuthSessionEntity, { userId });

      // Erase the email (no personal data is kept on the closed row).
      const tombstoneEmail = buildTombstoneEmail();
      await manager.update(
        UserEntity,
        { id: userId },
        {
          email: tombstoneEmail,
          provider: null,
          providerAccountId: null,
          displayName: null,
          deviceId: null,
          deviceIdHash: null,
          reviewReactivationLastWindowKey: null,
        },
      );
    });
  }

  /**
   * Clears synced app data while preserving the account, OAuth identity, push
   * tokens, and every active session. Existing sync rows become tombstones so
   * stale devices cannot restore them; a reset marker tells those devices to
   * wipe local-only state on their next pull.
   */
  async resetAppData(
    accessToken: string,
    _dto: ResetAppDataDto,
    clientIp = "unknown",
  ): Promise<ResetAppDataResponseDto> {
    if (await isAuthResetAppDataRateLimited(`ip:${clientIp}`)) {
      throw await authRateLimitExceeded(
        "reset-app-data",
        `ip:${clientIp}`,
        "Too many app data reset requests",
      );
    }

    const { user } = await this.getSessionByAccessToken(accessToken);
    if (user.accountType !== "user") {
      throw new ForbiddenException("App data reset requires a linked account");
    }

    const userId = user.id;
    const userMedia = await this.dataSource
      .getRepository(UserMediaEntity)
      .find({ where: { userId }, select: { id: true, storagePath: true } });
    await this.purgeAccountBlobStorage({
      userId,
      reportAttachmentPaths: [],
      userMediaPaths: userMedia.map((media) => media.storagePath),
    });

    const resetAt = new Date();
    await this.dataSource.transaction(async (manager) => {
      await manager.update(
        SyncRecordEntity,
        { userId },
        { data: {}, updatedAt: resetAt, deletedAt: resetAt },
      );

      const existingMarker = await manager.findOne(SyncRecordEntity, {
        where: { userId, entity: "data_reset", recordId: "data_reset" },
      });
      await manager.save(
        manager.create(SyncRecordEntity, {
          id: existingMarker?.id,
          userId,
          entity: "data_reset",
          recordId: "data_reset",
          data: { resetAt: resetAt.toISOString() },
          updatedAt: resetAt,
          deletedAt: null,
        }),
      );

      if (userMedia.length) {
        await manager.delete(UserMediaEntity, { userId });
      }
      await manager.delete(InAppNotificationEntity, { userId });
    });
    // The resetting device records this as its handled reset, so its next pull
    // doesn't wipe it a second time when the marker arrives.
    return { resetAt: resetAt.toISOString() };
  }

  /**
   * Best-effort deletion of account-owned blobs during deletion or data reset. Failures
   * are logged inside {@link AttachmentStorageService.remove}; we still proceed
   * with the DB wipe so cleanup is not blocked by a flaky CDN.
   */
  private async purgeAccountBlobStorage(options: {
    userId: string;
    reportAttachmentPaths: string[];
    userMediaPaths: string[];
  }): Promise<void> {
    const { userId, reportAttachmentPaths, userMediaPaths } = options;
    if (reportAttachmentPaths.length === 0 && userMediaPaths.length === 0) {
      return;
    }

    const results = await Promise.allSettled([
      ...reportAttachmentPaths.map((path) => this.attachmentStorage.remove(path)),
      ...userMediaPaths.map((path) => this.attachmentStorage.remove(path, "authenticated")),
    ]);

    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed > 0) {
      this.logger.warn(
        `Account ${userId}: ${failed}/${results.length} blob purge(s) failed during data cleanup`,
      );
    }
  }

  /** Refreshes a verified identity's profile fields and signs into that account. */
  private async signIntoExistingIdentity(
    existing: UserEntity,
    profile: OAuthProfile,
  ): Promise<AuthSessionResponseDto> {
    existing.email = profile.email ?? existing.email ?? null;
    existing.displayName = clampDisplayName(profile.displayName) ?? existing.displayName ?? null;
    await this.usersRepository.save(existing);
    return this.issueSession(existing);
  }

  /**
   * Find-or-create for a verified provider identity. Two concurrent first
   * sign-ins (double tap, web + native) both miss the lookup and both insert;
   * the loser hits the unique (`provider`, `providerAccountId`) index and is
   * retried once as a returning user instead of answering 500.
   */
  private async upsertProviderUser(
    provider: AuthProvider,
    profile: OAuthProfile,
  ): Promise<UserEntity> {
    try {
      return await this.upsertProviderUserOnce(provider, profile);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return this.upsertProviderUserOnce(provider, profile);
    }
  }

  private async upsertProviderUserOnce(
    provider: AuthProvider,
    profile: OAuthProfile,
  ): Promise<UserEntity> {
    // The provider's stable subject id is the authoritative identity key. Email
    // is non-authoritative metadata (mutable, and not unique across providers).
    const existing = await this.usersRepository.findOne({
      where: { provider, providerAccountId: profile.providerAccountId },
    });
    if (existing) {
      if (isTombstoneValue(existing.email)) {
        throw new BadRequestException("This account has been closed");
      }
      existing.email = profile.email ?? existing.email ?? null;
      existing.displayName = clampDisplayName(profile.displayName) ?? existing.displayName ?? null;
      return this.usersRepository.save(existing);
    }

    return this.usersRepository.save(
      this.usersRepository.create({
        id: randomUUID(),
        accountType: "user",
        provider,
        providerAccountId: profile.providerAccountId,
        email: profile.email ?? null,
        displayName: clampDisplayName(profile.displayName),
      }),
    );
  }

  /**
   * Guest lookup by device-id hash only. The legacy plaintext `users.deviceId`
   * column is never read: migration `NullLegacyUserDeviceId` backfilled every
   * hash and erased the plaintext.
   */
  private findGuestByDeviceIdHash(deviceIdHash: string): Promise<UserEntity | null> {
    return this.usersRepository.findOne(guestByDeviceIdHash(deviceIdHash));
  }

  /**
   * The redirect-URI allowlist on the generic `/auth/oauth/:provider` and
   * `/auth/link` routes (the dedicated Google / Apple routes already enforce it).
   */
  private assertLegacyRedirectUriAllowed(redirectUri: string | undefined): void {
    if (!redirectUri?.trim()) return;
    assertRedirectUriAllowed(this.configService, redirectUri, { allowAppScheme: true });
  }

  /** `clientInfo` defaults to the calling request's build (D82 session stamp). */
  private async issueSession(
    user: UserEntity,
    clientInfo?: ClientAppInfo,
  ): Promise<AuthSessionResponseDto> {
    const sessionId = randomUUID();
    const refreshToken = mintSessionRefreshToken(this.refreshTokenMacKey(), sessionId);
    const session = await this.sessionsRepository.save(
      this.sessionsRepository.create({
        id: sessionId,
        userId: user.id,
        user,
        // Only the hash is persisted; the plaintext goes to the client once.
        refreshToken: hashRefreshToken(refreshToken),
        refreshExpiresAt: this.refreshExpiry(),
        ...sessionClientStamp(new Date(), clientInfo),
      }),
    );

    const access = this.tokenService.signAccessToken(user.id, session.id);
    return this.toSessionResponse(user, access, refreshToken);
  }

  private async getSessionByAccessToken(accessToken: string) {
    const claims = this.tokenService.verifyAccessToken(accessToken);
    const session = await this.sessionsRepository.findOne({
      where: { id: claims.sid },
      relations: { user: true },
    });

    // A missing session means it was revoked (logout / relink) — reject even a
    // still-unexpired JWT.
    if (!session?.user || session.userId !== claims.sub) {
      throw new UnauthorizedException("Invalid or expired session");
    }
    if (isTombstoneValue(session.user.email)) {
      throw new UnauthorizedException("Account closed");
    }

    return { session, user: session.user };
  }

  private refreshExpiry(): Date {
    const days = this.configService.get("JWT_REFRESH_TTL_DAYS", { infer: true });
    return new Date(Date.now() + days * 86_400_000);
  }

  private toSessionResponse(
    user: UserEntity,
    access: { token: string; expiresIn: number },
    refreshToken: string,
  ): AuthSessionResponseDto {
    return {
      accessToken: access.token,
      accessTokenExpiresIn: access.expiresIn,
      refreshToken,
      accountType: user.accountType,
      userId: user.id,
      provider: user.provider as AuthProvider | undefined,
    };
  }

  private toUserResponse(user: UserEntity): AuthUserResponseDto {
    return {
      userId: user.id,
      accountType: user.accountType,
      provider: user.provider as AuthProvider | undefined,
      email: user.email ?? undefined,
      displayName: user.displayName ?? undefined,
    };
  }
}
