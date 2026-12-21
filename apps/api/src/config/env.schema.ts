import { GUEST_PURGE_DEFAULT_DAYS } from "@munib-tracker/shared/guest-retention";
import { Transform } from "class-transformer";
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from "class-validator";

export enum NodeEnvironment {
  Development = "development",
  Production = "production",
  Test = "test",
}

export enum DatabaseType {
  Postgres = "postgres",
  Sqlite = "sqlite",
}

/**
 * The insecure default JWT secret. Fine for local dev/test, but production must
 * override it with a strong secret — see the production check in
 * `validateEnvironment`.
 */
export const DEV_JWT_SECRET = "change-me-in-development";

/** Minimum acceptable JWT secret length (bytes) in production. */
export const MIN_PROD_JWT_SECRET_LENGTH = 32;

/** Upper bound for `TRUST_PROXY_HOPS` - anything deeper is a misconfiguration. */
export const MAX_TRUST_PROXY_HOPS = 10;

/** One or more `https://` URLs, comma-separated (`OVERPASS_URL`). */
export const HTTPS_URL_LIST_RE = /^https:\/\/[^\s,]+(?:\s*,\s*https:\/\/[^\s,]+)*$/;

/** Unset / blank stays `undefined`, so an empty `KEY=` line means "use the default". */
function blankToUndefined(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text === "" ? undefined : text;
}

export class EnvironmentVariables {
  @Transform(({ value }) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 3001;
  })
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT = 3001;

  @IsEnum(NodeEnvironment)
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @IsEnum(DatabaseType)
  DATABASE_TYPE: DatabaseType = DatabaseType.Postgres;

  /**
   * Preferred Postgres URI (same Session-pooler string as admin/marketing).
   * When set, TypeORM uses `url` instead of discrete DATABASE_HOST / USER / etc.
   * On Vercel (API project) this is required — name it DATABASE_URL, not POSTGRES_URL.
   */
  @IsString()
  @IsOptional()
  DATABASE_URL?: string;

  /**
   * Optional override for TypeORM migrations only (Vercel build). When unset,
   * `DATABASE_URL` is used and transaction-pooler URLs (:6543) are upgraded to session (:5432).
   */
  @IsString()
  @IsOptional()
  DATABASE_MIGRATE_URL?: string;

  @IsString()
  @IsOptional()
  DATABASE_HOST = "localhost";

  @Transform(({ value }) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 5432;
  })
  @IsInt()
  @Min(1)
  @Max(65535)
  DATABASE_PORT = 5432;

  @IsString()
  @IsOptional()
  DATABASE_USER = "postgres";

  @IsString()
  @IsOptional()
  DATABASE_PASSWORD = "postgres";

  @IsString()
  @IsOptional()
  DATABASE_NAME = "munib_tracker";

  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  DATABASE_SSL = false;

  /**
   * Whether to verify the database server's TLS certificate chain when
   * `DATABASE_SSL=true`. Defaults to `true` (secure): an unverified TLS
   * connection offers no protection against an active MITM. Only set this to
   * `false` for a managed provider that presents a self-signed certificate, and
   * prefer supplying that provider's CA via `DATABASE_CA_CERT` instead.
   */
  @Transform(({ value }) => !(value === false || value === "false"))
  @IsBoolean()
  DATABASE_SSL_REJECT_UNAUTHORIZED = true;

  /**
   * Optional PEM-encoded CA certificate used to verify the database server's TLS
   * certificate. Keep it on one line with literal `\n` between PEM lines (they are
   * expanded before use), the same convention as `APPLE_PRIVATE_KEY`.
   */
  @IsString()
  @IsOptional()
  DATABASE_CA_CERT?: string;

  @IsString()
  JWT_SECRET = DEV_JWT_SECRET;

  /**
   * Access-token lifetime: `<n>s|m|h|d` (e.g. `15m`, `1h`).
   * `TokenService` caps it at 24h; production logs a boot warning above 1h and
   * for values it cannot parse (see `production-warnings.ts`).
   */
  @IsString()
  @IsOptional()
  JWT_ACCESS_TTL = "15m";

  /** Refresh-token lifetime in days. */
  @Transform(({ value }) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 30;
  })
  @IsInt()
  @Min(1)
  @Max(365)
  JWT_REFRESH_TTL_DAYS = 30;

  /**
   * Days after sign-up before an unverified guest (one never-refreshed,
   * expired session and no data — crawler renders and one-off bounces) is
   * deleted by `GuestRetentionService`. `0` turns the cleanup off.
   */
  @Transform(({ value }) => {
    if (value === undefined || value === null || String(value).trim() === "") {
      return GUEST_PURGE_DEFAULT_DAYS;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  })
  @IsInt()
  @Min(0)
  @Max(3650)
  GUEST_PURGE_AFTER_DAYS = GUEST_PURGE_DEFAULT_DAYS;

  @IsString()
  @IsOptional()
  CORS_ORIGINS?: string;

  /**
   * Reverse-proxy hops Express trusts when resolving the client IP for per-IP
   * rate limits (`common/client-ip.ts`): an integer 0-10. Unset = 1 on Vercel,
   * 0 elsewhere. An invalid value refuses to boot: silently falling back would
   * leave rate limits keyed on the wrong address.
   */
  // Read the raw value: implicit conversion would already have turned a blank
  // string into 0 by the time `value` reaches a transform.
  @Transform(({ obj }) => {
    const text = blankToUndefined((obj as { TRUST_PROXY_HOPS?: unknown }).TRUST_PROXY_HOPS);
    return text === undefined ? undefined : Number(text);
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_TRUST_PROXY_HOPS)
  TRUST_PROXY_HOPS?: number;

  /**
   * Escape hatch, default off: re-enables the legacy code-only TV pairing
   * (`POST /auth/tv/pairing` without `pollSecret: true`, collected through
   * `GET /auth/tv/pairing/:code`), where the code shown on the TV is also the
   * credential that collects the session (API-SEC-1). Only `true` turns it on.
   */
  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  AUTH_TV_LEGACY_PAIRING = false;

  /**
   * Allowed Google OAuth client IDs (comma/space separated) for access-token /
   * id_token audience checks. Include Web + iOS + Android client ids.
   * Example: web-xxx.apps.googleusercontent.com,ios-xxx.apps.googleusercontent.com
   */
  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_CLIENT_IDS?: string;

  /**
   * Web OAuth client id used for the authorization-code + secret exchange.
   * Defaults to the first entry in `GOOGLE_OAUTH_CLIENT_IDS` when unset.
   */
  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_WEB_CLIENT_ID?: string;

  /** Web OAuth client secret (API only — never ship in the Expo app). */
  @IsString()
  @IsOptional()
  GOOGLE_OAUTH_WEB_CLIENT_SECRET?: string;

  /**
   * Allowed audiences for Apple id_token verification (comma/space separated).
   * Include the iOS bundle id (native Sign in with Apple) and, when using the
   * web/Android Apple OAuth flow, the Services ID.
   */
  @IsString()
  @IsOptional()
  APPLE_CLIENT_IDS?: string;

  /** Legacy single Apple audience when `APPLE_CLIENT_IDS` is unset. */
  @IsString()
  @IsOptional()
  APPLE_CLIENT_ID?: string;

  @IsString()
  @IsOptional()
  APPLE_CLIENT_SECRET?: string;

  /**
   * Comma-separated redirect URIs allowed for OAuth code exchange (web origins,
   * Google reversed schemes, Apple API callback, App Link return URLs).
   * Required in production when exchanging authorization codes.
   */
  @IsString()
  @IsOptional()
  OAUTH_REDIRECT_URI_ALLOWLIST?: string;

  /** Apple Services ID used as the `client_id` for the web/Android OAuth code exchange. */
  @IsString()
  @IsOptional()
  APPLE_SERVICES_ID?: string;

  /** Apple developer Team ID (issuer of the client-secret JWT). */
  @IsString()
  @IsOptional()
  APPLE_TEAM_ID?: string;

  /** Key ID of the Apple .p8 private key (Sign in with Apple key). */
  @IsString()
  @IsOptional()
  APPLE_KEY_ID?: string;

  /**
   * Apple .p8 private key (PKCS#8 PEM). In `.env` keep it on one line with literal
   * `\n` between PEM lines; we expand them before importing.
   */
  @IsString()
  @IsOptional()
  APPLE_PRIVATE_KEY?: string;

  @IsString()
  @IsOptional()
  FACEBOOK_APP_ID?: string;

  @IsString()
  @IsOptional()
  FACEBOOK_APP_SECRET?: string;

  /** Directory for content-report attachment files (default: ./uploads/reports). */
  @IsString()
  @IsOptional()
  REPORT_ATTACHMENTS_DIR = "./uploads/reports";

  /** Directory for private user media when Cloudinary is unset (default: ./uploads/user-media). */
  @IsString()
  @IsOptional()
  USER_MEDIA_DIR = "./uploads/user-media";

  /**
   * Cloudinary cloud name for report attachments (required on Vercel).
   * When set with API key + secret, files are stored as `cloudinary:{public_id}`.
   */
  @IsString()
  @IsOptional()
  CLOUDINARY_CLOUD_NAME?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_API_KEY?: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_API_SECRET?: string;

  /** Optional Cloudinary folder prefix for report attachments (default: munib-tracker/reports). */
  @IsString()
  @IsOptional()
  CLOUDINARY_FOLDER?: string;

  /**
   * Optional Cloudinary folder prefix for private custom-adhkar images
   * (default: munib-tracker/custom-adhkar). Assets land in
   * `{prefix}/{userId}/…` and use authenticated delivery.
   */
  @IsString()
  @IsOptional()
  CLOUDINARY_USER_MEDIA_FOLDER?: string;

  /**
   * Optional Redis URL for shared rate limits, JSON caches, and cron locks.
   * When unset, rate limits stay in-memory per process and caches are skipped.
   * Redis Cloud: paste console URI as-is (`redis://` if TLS off, `rediss://` if on).
   */
  @IsString()
  @IsOptional()
  REDIS_URL?: string;

  /**
   * Optional override for REDIS_URL scheme: `true` → rediss://, `false` → redis://.
   * Leave unset to keep the pasted scheme.
   */
  @IsString()
  @IsOptional()
  REDIS_TLS?: string;

  /**
   * Optional key namespace segment (defaults to NODE_ENV).
   * Keys are stored as `mt:{prefix}:…`.
   */
  @IsString()
  @IsOptional()
  REDIS_KEY_PREFIX?: string;

  /** Web Push VAPID public key (optional; exposed via GET /notifications/vapid-public-key). */
  @IsString()
  @IsOptional()
  VAPID_PUBLIC_KEY?: string;

  /** Web Push VAPID private key (API scheduler + admin broadcasts). */
  @IsString()
  @IsOptional()
  VAPID_PRIVATE_KEY?: string;

  /** mailto: or https: VAPID subject. Defaults to support@munibtracker.app. */
  @IsString()
  @IsOptional()
  VAPID_SUBJECT?: string;

  /**
   * Bearer secret for `POST /surface-push/internal/dispatch-due`
   * (cron fallback for Expo + Web Push jobs).
   */
  @IsString()
  @IsOptional()
  SURFACE_PUSH_CRON_SECRET?: string;

  /**
   * Public API origin used for QStash callbacks (no trailing slash),
   * e.g. https://api.munibtracker.app
   */
  @IsString()
  @IsOptional()
  API_PUBLIC_URL?: string;

  /**
   * Masjid finder: Geoapify Places key (free plan, server-only secret — see
   * docs/GEOAPIFY.md). Unset = public Overpass only.
   */
  @IsString()
  @IsOptional()
  GEOAPIFY_API_KEY?: string;

  /**
   * Overpass endpoint(s) for the masjid finder: one `https://` URL or a
   * comma-separated list, tried in order. Unset = the public mirrors in
   * `masjids/overpass.client.ts`. Anything that is not https refuses to boot
   * (it used to be ignored silently, leaving the default mirrors in use).
   */
  @Transform(({ value }) => blankToUndefined(value))
  @IsOptional()
  @IsString()
  @Matches(HTTPS_URL_LIST_RE, {
    message: "OVERPASS_URL must be one or more https:// URLs separated by commas",
  })
  OVERPASS_URL?: string;

  /** Geoapify credits per UTC day the masjid finder may spend (default 3000, the free plan). */
  @IsString()
  @IsOptional()
  GEOAPIFY_DAILY_CREDITS?: string;

  /** Upstash QStash token for durable ActivityKit phase scheduling. */
  @IsString()
  @IsOptional()
  QSTASH_TOKEN?: string;

  @IsString()
  @IsOptional()
  QSTASH_CURRENT_SIGNING_KEY?: string;

  @IsString()
  @IsOptional()
  QSTASH_NEXT_SIGNING_KEY?: string;

  /**
   * Bearer secret for `POST /live-activities/internal/dispatch-due`
   * (cron-job.org fallback when QStash is unavailable).
   */
  @IsString()
  @IsOptional()
  LIVE_ACTIVITY_CRON_SECRET?: string;

  /**
   * Optional 32-byte key (base64) for encrypting ActivityKit push tokens at rest.
   * When unset, a key is derived from JWT_SECRET.
   */
  @IsString()
  @IsOptional()
  ACTIVITYKIT_TOKEN_ENCRYPTION_KEY?: string;

  /** Apple Developer Team ID for APNs JWT auth (may match APPLE_TEAM_ID). */
  @IsString()
  @IsOptional()
  APNS_TEAM_ID?: string;

  /** Key ID of the APNs Auth Key (.p8). */
  @IsString()
  @IsOptional()
  APNS_KEY_ID?: string;

  /**
   * APNs Auth Key PEM. Keep on one line with literal `\n` between PEM lines
   * (same convention as APPLE_PRIVATE_KEY). Prefer a dedicated APNs key.
   */
  @IsString()
  @IsOptional()
  APNS_PRIVATE_KEY?: string;

  /** iOS app bundle id for Live Activity APNs topic (default: app.munibtracker). */
  @IsString()
  @IsOptional()
  APNS_BUNDLE_ID?: string;
}
