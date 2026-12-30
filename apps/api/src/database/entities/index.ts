import type { AppVersionPlatform } from "@munib-tracker/shared/app-version-platforms";
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { JSON_COLUMN_TYPE, TIMESTAMP_TYPE, usingSqlite } from "./column-types";

export * from "./circles";

@Entity("users")
// The provider's stable subject id is the authoritative identity key; email is
// non-authoritative metadata. Unique per (provider, providerAccountId) so two
// distinct provider accounts can never collapse into one row.
@Index(["provider", "providerAccountId"], {
  unique: true,
  where: '"providerAccountId" IS NOT NULL',
})
export class UserEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "varchar", length: 16 })
  accountType!: "guest" | "user";

  @Column({ type: "varchar", length: 32, nullable: true })
  provider?: string | null;

  /** The provider's stable subject id (Google/Apple `sub`, Facebook `id`). */
  @Column({ type: "varchar", length: 255, nullable: true })
  providerAccountId?: string | null;

  @Column({ type: "varchar", length: 320, nullable: true })
  email?: string | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  displayName?: string | null;

  /**
   * Legacy plaintext guest device id - dead column. Never read or written by
   * the API (see `deviceIdHash`); migration `NullLegacyUserDeviceId` erased
   * every value. Kept nullable for one release so the schema still matches the
   * previous build; follow-up: drop the column and this property.
   */
  @Column({ type: "varchar", length: 128, nullable: true })
  deviceId?: string | null;

  /**
   * SHA-256 hex of the guest device id. The device id is a bearer credential
   * for the guest account, so only its hash is stored at rest.
   */
  @Index("IDX_users_deviceIdHash")
  @Column({ type: "varchar", length: 64, nullable: true })
  deviceIdHash?: string | null;

  /** Dedupe bucket for server-side review-reactivation push (60-day windows). */
  @Column({ type: "varchar", length: 32, nullable: true })
  reviewReactivationLastWindowKey?: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity("auth_sessions")
export class AuthSessionEntity {
  @PrimaryColumn("uuid")
  id!: string;

  /** Indexed for logout-all / account deletion (`DELETE … WHERE "userId"`), migration 1720000017000. */
  @Index("IDX_auth_sessions_userId")
  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  /**
   * Opaque, rotating refresh token. Access tokens are stateless JWTs that carry
   * this session's id, so we only persist the refresh secret here.
   */
  @Index({ unique: true })
  @Column({ type: "varchar", length: 64 })
  refreshToken!: string;

  @Column({ type: TIMESTAMP_TYPE })
  refreshExpiresAt!: Date;

  /**
   * SHA-256 hex of the refresh token this session rotated away from. Presenting
   * it again is either a retry whose response was lost (inside the grace
   * window) or reuse of a stolen token (outside it -> the session is revoked).
   */
  @Index("IDX_auth_sessions_previousRefreshToken")
  @Column({ type: "varchar", length: 64, nullable: true })
  previousRefreshToken?: string | null;

  /** When the last rotation happened (start of the retry grace window). */
  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  rotatedAt?: Date | null;

  /**
   * The current refresh token, AES-256-GCM sealed with a key derived from the
   * *previous* token. Lets a retry inside the grace window receive the same
   * rotated token again; unreadable without the previous token itself.
   */
  @Column({ type: "varchar", length: 255, nullable: true })
  rotatedTokenSealed?: string | null;

  /** Client X-App-Version when the session was issued or last rotated (D82). */
  @Column({ type: "varchar", length: 32, nullable: true })
  appVersion?: string | null;

  /** Client X-App-Platform (normalized `AppVersionPlatform`) at issue / rotation. */
  @Column({ type: "varchar", length: 16, nullable: true })
  appPlatform?: string | null;

  /** Last issue / rotation time — "active device" for installed-version stats. */
  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  lastSeenAt?: Date | null;

  @CreateDateColumn()
  createdAt!: Date;
}

@Entity("sync_records")
@Index(["userId", "entity", "recordId"], { unique: true })
// Delta pull: filter + keyset-order on the server change cursor per user.
@Index("IDX_sync_records_user_serverUpdatedAt", ["userId", "serverUpdatedAt", "id"])
export class SyncRecordEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column("uuid")
  userId!: string;

  @Column({ type: "varchar", length: 64 })
  entity!: string;

  @Column({ type: "varchar", length: 128 })
  recordId!: string;

  @Column({ type: "simple-json" })
  data!: Record<string, unknown>;

  /**
   * The editing device's clock. Last-write-wins only: never a pull cursor,
   * because a device can push an edit long after it was made.
   */
  @Column({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  deletedAt?: Date | null;

  /**
   * Server change cursor: when this row was last written on the server. Pull
   * filters and orders on it (`SyncService.pull`); clients never send it.
   *
   * Stamped on every write. On Postgres a trigger sets `clock_timestamp()`
   * (migration `SyncServerCursor`), so writers that don't know the column are
   * covered too. `@UpdateDateColumn` gives the same for SQLite test runs and
   * for `manager.update()` / `save()` callers such as "Reset app data".
   * `timestamptz(3)`: an instant, in the millisecond precision a JS `Date`
   * round-trips (the keyset cursor compares it for equality).
   */
  @UpdateDateColumn(usingSqlite ? { type: "datetime" } : { type: "timestamptz", precision: 3 })
  serverUpdatedAt!: Date;
}

@Entity("content_reports")
@Index(["userId", "createdAt"])
export class ContentReportEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 32 })
  status!: string;

  @Column({ type: "varchar", length: 64 })
  issueType!: string;

  @Column({ type: "text" })
  description!: string;

  @Column({ type: "text", nullable: true })
  suggestedCorrection?: string | null;

  @Column({ type: "text", nullable: true })
  userReference?: string | null;

  @Column({ type: "simple-json" })
  content!: Record<string, unknown>;

  @Column({ type: "varchar", length: 32, nullable: true })
  appVersion?: string | null;

  @Column({ type: "varchar", length: 16, nullable: true })
  platform?: string | null;

  @Column({ type: "text", nullable: true })
  adminNotes?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  resolvedAt?: Date | null;

  /** Admin reply the reporter sees on My reports + in their inbox (D84). */
  @Column({ type: "text", nullable: true })
  adminReply?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  repliedAt?: Date | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

/**
 * Per-platform semver thresholds for soft/hard update prompts. One row per
 * separately versioned build — phone, web, Apple TV, Android TV, Fire TV (`APP_VERSION_PLATFORMS`).
 */
@Entity("app_versions")
export class AppVersionEntity {
  @PrimaryColumn({ type: "varchar", length: 16 })
  platform!: AppVersionPlatform;

  @Column({ type: "varchar", length: 32 })
  latestVersion!: string;

  @Column({ type: "varchar", length: 32 })
  minSoftVersion!: string;

  @Column({ type: "varchar", length: 32 })
  minHardVersion!: string;

  @Column({ type: "text", nullable: true })
  message?: string | null;

  @Column({ type: "varchar", length: 512, nullable: true })
  storeUrl?: string | null;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity("app_feedback")
@Index(["userId", "createdAt"])
export class AppFeedbackEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 128 })
  deviceId!: string;

  @Column({ type: "int" })
  rating!: number;

  @Column({ type: "text", nullable: true })
  message?: string | null;

  @Column({ type: "varchar", length: 64 })
  source!: string;

  @Column({ type: "varchar", length: 64, nullable: true })
  triggerId?: string | null;

  @Column({ type: "varchar", length: 32 })
  appVersion!: string;

  @Column({ type: "varchar", length: 16 })
  platform!: string;

  @Column({ type: "varchar", length: 16, nullable: true })
  locale?: string | null;

  /** Admin triage state (D83): new | reviewed | actioned | archived. Admin-written only. */
  @Column({ type: "varchar", length: 16, default: "new" })
  status!: string;

  @Column({ type: "text", nullable: true })
  adminNotes?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  triagedAt?: Date | null;

  @CreateDateColumn()
  createdAt!: Date;
}

/**
 * Cron run log (`cron_runs`, created by migration 1720000005000 for the admin
 * broadcast cron). The API writes `api:*` rows (D86) via `CronRunRecorder`;
 * snake_case columns mirror `cronRunsTable` in `@munib-tracker/db`.
 */
@Entity("cron_runs")
export class CronRunEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: "bucket_id", type: "text" })
  bucketId!: string;

  @Column({ type: "text" })
  status!: "ok" | "error";

  @Column({ name: "job_ids", type: JSON_COLUMN_TYPE, nullable: true })
  jobIds?: string[] | null;

  @Column({ name: "duration_ms", type: "int", nullable: true })
  durationMs?: number | null;

  @Column({ name: "error_message", type: "text", nullable: true })
  errorMessage?: string | null;

  @Column({ name: "started_at", type: TIMESTAMP_TYPE })
  startedAt!: Date;

  @Column({ name: "finished_at", type: TIMESTAMP_TYPE, nullable: true })
  finishedAt?: Date | null;
}

/**
 * Remote config rows (D85): `switch:<name>` → `{ enabled }`, `banner` → banner or
 * null. Written by the admin console only; served by `GET /remote-config`.
 */
@Entity("app_remote_config")
export class AppRemoteConfigEntity {
  @PrimaryColumn({ type: "varchar", length: 64 })
  key!: string;

  @Column({ type: JSON_COLUMN_TYPE })
  value!: unknown;

  @UpdateDateColumn()
  updatedAt!: Date;

  @Column({ type: "varchar", length: 320, nullable: true })
  updatedByEmail?: string | null;
}

/** Marketing-site contact form submissions (anonymous; keyed by email for rate limits). */
@Entity("contact_messages")
@Index(["email", "createdAt"])
@Index(["status", "createdAt"])
@Index(["createdAt"])
export class ContactMessageEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "varchar", length: 100 })
  name!: string;

  @Column({ type: "varchar", length: 254 })
  email!: string;

  @Column({ type: "text" })
  message!: string;

  /** Triage: new | in_progress | closed */
  @Column({ type: "varchar", length: 32, default: "new" })
  status!: string;

  @Column({ type: "text", nullable: true })
  adminNotes?: string | null;

  @Column({ type: "varchar", length: 64, nullable: true })
  ipAddress?: string | null;

  @Column({ type: "varchar", length: 512, nullable: true })
  userAgent?: string | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}

/** Failed on-demand OSS CDN downloads reported by the Expo app (Qur'an/hadith/fonts/audio). */
@Entity("oss_content_download_failures")
@Index(["contentKind", "createdAt"])
@Index(["contentKey", "createdAt"])
@Index(["sourceProvider", "createdAt"])
@Index(["createdAt"])
export class OssContentDownloadFailureEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 64 })
  contentKind!: string;

  /** Stable grouping key, e.g. `quran_edition:en-saheehintl:2` or `hadith:bukhari:ur`. */
  @Column({ type: "varchar", length: 256 })
  contentKey!: string;

  @Column({ type: "varchar", length: 128 })
  sourceProvider!: string;

  @Column({ type: "text" })
  sourceUrl!: string;

  @Column({ type: "simple-json" })
  contentMeta!: Record<string, unknown>;

  @Column({ type: "varchar", length: 64 })
  errorCode!: string;

  @Column({ type: "text" })
  errorMessage!: string;

  @Column({ type: "int", nullable: true })
  httpStatus?: number | null;

  @Column({ type: "varchar", length: 32 })
  appVersion!: string;

  @Column({ type: "varchar", length: 16 })
  platform!: string;

  @Column({ type: "varchar", length: 16, nullable: true })
  locale?: string | null;

  @Column({ type: "varchar", length: 16, nullable: true })
  translationLocale?: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}

@Entity("content_report_attachments")
/** FK lookups (attachment counts, cascade on report delete), migration 1720000080000. */
@Index("content_report_attachments_reportId_idx", ["reportId"])
export class ContentReportAttachmentEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column("uuid")
  reportId!: string;

  @ManyToOne(() => ContentReportEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "reportId" })
  report!: ContentReportEntity;

  @Column({ type: "varchar", length: 128 })
  mimeType!: string;

  @Column({ type: "varchar", length: 255 })
  filename!: string;

  @Column({ type: "int" })
  sizeBytes!: number;

  @Column({ type: "varchar", length: 512 })
  storagePath!: string;

  @CreateDateColumn()
  createdAt!: Date;
}

/** Private user-owned images (e.g. custom adhkar attachments). */
@Entity("user_media")
@Index(["userId", "createdAt"])
export class UserMediaEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 128 })
  mimeType!: string;

  @Column({ type: "varchar", length: 255 })
  filename!: string;

  @Column({ type: "int" })
  sizeBytes!: number;

  /** Disk path or `cloudinary:{public_id}` (authenticated delivery). */
  @Column({ type: "varchar", length: 512 })
  storagePath!: string;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;
}

/** Server-synced in-app inbox rows (including admin broadcast announcements). */
@Entity("in_app_notifications")
@Index("in_app_notifications_userId_idx", ["userId"])
/** Inbox retention sweep (D81, migration 1720000082000). */
@Index("in_app_notifications_createdAt_idx", ["createdAt"])
@Index("in_app_notifications_user_read_idx", ["userId", "readAt"])
@Index("in_app_notifications_broadcastId_idx", ["broadcastId"])
@Index("in_app_notifications_user_dedupe", ["userId", "dedupeKey"], { unique: true })
/** Partial index (unpushed digest rows) from migration 1720000025000. */
@Index("in_app_notifications_digest_unpushed_idx", { synchronize: false })
export class InAppNotificationEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar" })
  kind!: string;

  @Column({ type: "text" })
  title!: string;

  @Column({ type: "text" })
  body!: string;

  @Column({ type: "text", nullable: true })
  subtitle?: string | null;

  @Column({ type: JSON_COLUMN_TYPE, nullable: true })
  routeData?: Record<string, unknown> | null;

  @Column({ type: "text", nullable: true })
  dedupeKey?: string | null;

  @Column({ type: "int", nullable: true })
  broadcastId?: number | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  readAt?: Date | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  clickedAt?: Date | null;

  /**
   * When the OS push for this row went out. Set by the weekly family digest
   * only (a NULL digest row is retried by a later pass); other rows leave it
   * NULL. Migration 1720000025000.
   */
  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  pushedAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;
}

/** Closure analytics for deleted accounts — no PII. */
@Entity("deleted_accounts")
@Index(["deletedAt"])
@Index(["primaryReason"])
@Index(["formerUserId"])
export class DeletedAccountEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column("uuid")
  formerUserId!: string;

  @Column({ type: "varchar", length: 64 })
  primaryReason!: string;

  @Column({ type: "text", nullable: true })
  details?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  accountCreatedAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  deletedAt!: Date;
}

/** Expo / web push tokens for linked users. */
@Entity("push_tokens")
@Index("push_tokens_userId_idx", ["userId"])
@Index("push_tokens_user_device", ["userId", "deviceId"], { unique: true })
/**
 * One row per token (a token identifies one device). Postgres enforces it with
 * a unique index on `md5("token")` (web tokens can exceed the btree entry
 * limit) plus a hash index for `token = …` lookups — both hand-written in
 * migration 1720000017000, so TypeORM must not sync them there. SQLite (tests)
 * gets a plain unique index on the column with the same name.
 */
@(
  usingSqlite
    ? Index("push_tokens_token_unique", ["token"], { unique: true })
    : Index("push_tokens_token_unique", { synchronize: false })
)
@Index("push_tokens_token_lookup_idx", { synchronize: false })
@Index("push_tokens_expo_ticket_idx", { synchronize: false })
export class PushTokenEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "text" })
  token!: string;

  @Column({ type: "text", nullable: true })
  deviceId?: string | null;

  @Column({ type: "varchar", default: "expo" })
  platform!: string;

  @Column({ type: "text", nullable: true })
  locale?: string | null;

  @Column({ type: "text", nullable: true })
  clientPlatform?: string | null;

  /**
   * Device IANA time zone (e.g. `Asia/Karachi`) reported at registration, for
   * per-user local-time admin broadcasts. NULL for older app builds or an
   * unrecognised value (migration 1720000021000).
   */
  @Index("push_tokens_timeZone_idx")
  @Column({ type: "varchar", length: 64, nullable: true })
  timeZone?: string | null;

  /**
   * Expo ticket id of the last circle/digest push to this token, checked
   * against Expo receipts by the surface-push cron (JOB-6) and then cleared.
   */
  @Column({ type: "varchar", length: 64, nullable: true })
  expoTicketId?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  expoTicketAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}

/** Per-activity APNs token. Tokens are encrypted; hashes support rotation/upsert lookup. */
@Entity("live_activity_push_tokens")
@Index("live_activity_push_tokens_user_idx", ["userId"])
@Index("live_activity_push_tokens_expires_idx", ["status", "expiresAt"])
@Index("live_activity_push_tokens_activity_unique", ["activityId"], { unique: true })
@Index("live_activity_push_tokens_hash_unique", ["tokenHash"], { unique: true })
export class LiveActivityPushTokenEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 128 })
  activityId!: string;

  @Column({ type: "varchar", length: 64 })
  tokenHash!: string;

  @Column({ type: "text" })
  tokenCiphertext!: string;

  @Column({ type: "varchar", length: 16 })
  apnsEnvironment!: "sandbox" | "production";

  @Column({ type: "varchar", length: 16, default: "active" })
  status!: "active" | "ended" | "invalid" | "expired";

  @Column({ type: TIMESTAMP_TYPE })
  expiresAt!: Date;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  lastPushAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}

/** Durable source of truth for each scheduled ActivityKit content-state update. */
@Entity("live_activity_push_jobs")
@Index("live_activity_push_jobs_due_idx", ["status", "executeAt"])
@Index("live_activity_push_jobs_activity_idx", ["activityTokenId"])
@Index("live_activity_push_jobs_phase_unique", ["activityTokenId", "phase", "executeAt"], {
  unique: true,
})
export class LiveActivityPushJobEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "integer" })
  activityTokenId!: number;

  @ManyToOne(() => LiveActivityPushTokenEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "activityTokenId" })
  activityToken!: LiveActivityPushTokenEntity;

  @Column({ type: "varchar", length: 32 })
  phase!: string;

  @Column({ type: TIMESTAMP_TYPE })
  executeAt!: Date;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  staleAt?: Date | null;

  @Column({ type: "text" })
  contentStateJson!: string;

  @Column({ type: "varchar", length: 16, default: "pending" })
  status!: "pending" | "processing" | "delivered" | "failed" | "cancelled";

  @Column({ type: "text", nullable: true })
  qstashMessageId?: string | null;

  @Column({ type: "integer", default: 0 })
  attempts!: number;

  @Column({ type: "text", nullable: true })
  lastError?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  deliveredAt?: Date | null;

  /** Backoff: the cron path skips this job until then (JOB-4). */
  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  nextAttemptAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}

/** Expo / Web Push registration for Android Live Updates and scheduled Web Push. */
@Entity("surface_push_registrations")
@Index("surface_push_registrations_user_idx", ["userId"])
@Index("surface_push_registrations_target_unique", ["targetHash"], { unique: true })
@Index("surface_push_registrations_session_idx", ["sessionId"])
/** Per-tick expiry and retention purge, migration 1720000080000. */
@Index("surface_push_registrations_status_expires_idx", ["status", "expiresAt"])
@Index("surface_push_registrations_status_updated_idx", ["status", "updatedAt"])
export class SurfacePushRegistrationEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column("uuid")
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "userId" })
  user!: UserEntity;

  @Column({ type: "varchar", length: 16 })
  channel!: "expo" | "web_push";

  /** SHA-256 of the Expo token or Web Push endpoint for upsert / dedupe. */
  @Column({ type: "varchar", length: 64 })
  targetHash!: string;

  /** Expo push token or serialized Web Push subscription JSON. */
  @Column({ type: "text" })
  target!: string;

  @Column({ type: "varchar", length: 128, nullable: true })
  sessionId?: string | null;

  @Column({ type: "varchar", length: 128, nullable: true })
  deviceId?: string | null;

  @Column({ type: "varchar", length: 16, default: "active" })
  status!: "active" | "ended" | "invalid" | "expired";

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  expiresAt?: Date | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  lastPushAt?: Date | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}

/** Durable QStash/cron jobs for Expo data + Web Push phase delivery. */
@Entity("surface_push_jobs")
@Index("surface_push_jobs_due_idx", ["status", "executeAt"])
@Index("surface_push_jobs_registration_idx", ["registrationId"])
@Index("surface_push_jobs_dedupe_unique", ["registrationId", "dedupeKey"], { unique: true })
/** Per-tick retention purge of finished jobs, migration 1720000080000. */
@Index("surface_push_jobs_status_updated_idx", ["status", "updatedAt"])
/** Partial index (`WHERE "expoTicketId" IS NOT NULL`) from migration 1720000017000. */
@Index("surface_push_jobs_expo_ticket_idx", { synchronize: false })
export class SurfacePushJobEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "integer" })
  registrationId!: number;

  @ManyToOne(() => SurfacePushRegistrationEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "registrationId" })
  registration!: SurfacePushRegistrationEntity;

  @Column({ type: "varchar", length: 16 })
  channel!: "expo" | "web_push";

  @Column({ type: "varchar", length: 32 })
  phase!: string;

  @Column({ type: "varchar", length: 160 })
  dedupeKey!: string;

  @Column({ type: TIMESTAMP_TYPE })
  executeAt!: Date;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  staleAt?: Date | null;

  @Column({ type: "text" })
  payloadJson!: string;

  @Column({ type: "varchar", length: 16, default: "pending" })
  status!: "pending" | "processing" | "delivered" | "failed" | "cancelled";

  @Column({ type: "text", nullable: true })
  qstashMessageId?: string | null;

  @Column({ type: "integer", default: 0 })
  attempts!: number;

  @Column({ type: "text", nullable: true })
  lastError?: string | null;

  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  deliveredAt?: Date | null;

  /** Backoff: the cron path skips this job until then (JOB-4). */
  @Column({ type: TIMESTAMP_TYPE, nullable: true })
  nextAttemptAt?: Date | null;

  /** Expo ticket id of the delivered push; cleared once its receipt is checked (JOB-6). */
  @Column({ type: "varchar", length: 64, nullable: true })
  expoTicketId?: string | null;

  @CreateDateColumn({ type: TIMESTAMP_TYPE })
  createdAt!: Date;

  @UpdateDateColumn({ type: TIMESTAMP_TYPE })
  updatedAt!: Date;
}
