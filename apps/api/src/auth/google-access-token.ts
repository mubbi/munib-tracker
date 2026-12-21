import { ConfigService } from "@nestjs/config";
import type { EnvironmentVariables } from "../config/env.schema";
import { NodeEnvironment } from "../config/env.schema";

export interface GoogleTokenInfo {
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

/**
 * Thrown when tokeninfo succeeds but azp/aud is not in `GOOGLE_OAUTH_CLIENT_IDS`.
 * `message` is operator detail (env var name, the foreign client id): log it
 * server-side, never return it to the caller.
 */
export class GoogleAccessTokenAudienceError extends Error {
  readonly clientId: string | undefined;

  constructor(clientId: string | undefined) {
    super(
      clientId
        ? `Google token audience mismatch: token was issued for "${clientId}", which is not in GOOGLE_OAUTH_CLIENT_IDS. Include the Web, iOS, and Android client IDs (comma-separated).`
        : "Google token is missing azp/aud; cannot validate audience against GOOGLE_OAUTH_CLIENT_IDS.",
    );
    this.name = "GoogleAccessTokenAudienceError";
    this.clientId = clientId;
  }
}

/** Thrown when the server lacks the Google client configuration it needs. */
export class GoogleAccessTokenConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAccessTokenConfigError";
  }
}

/** Caller-facing text for the two errors above (no env names, no client ids). */
export const GOOGLE_TOKEN_REJECTED_MESSAGE = "Invalid Google token";
export const GOOGLE_NOT_CONFIGURED_MESSAGE = "Google sign-in is not available right now";

function isGoogleEmailVerified(value: unknown): boolean {
  return value === true || value === "true";
}

function getAllowedGoogleClientIds(config: ConfigService<EnvironmentVariables, true>): string[] {
  const list = config.get("GOOGLE_OAUTH_CLIENT_IDS", { infer: true })?.trim();
  if (list) {
    return list
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const ids: string[] = [];
  const web = config.get("GOOGLE_OAUTH_WEB_CLIENT_ID", { infer: true })?.trim();
  if (web) ids.push(web);
  return ids;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function verifiedGoogleEmail(
  email: string | undefined,
  emailVerified: unknown,
): string | undefined {
  const trimmed = optionalNonEmptyString(email);
  return trimmed && isGoogleEmailVerified(emailVerified) ? trimmed.toLowerCase() : undefined;
}

type GoogleTokenInfoResponse = GoogleTokenInfo & {
  aud?: string;
  azp?: string;
  email_verified?: boolean | string;
  error?: string;
  error_description?: string;
};

type GoogleUserInfoResponse = {
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  error?: string;
  error_description?: string;
};

/** Upper bound for each Google round trip (tokeninfo, userinfo), body included. */
export const GOOGLE_REQUEST_TIMEOUT_MS = 8000;

/**
 * Profile fields (name, picture) come from OpenID userinfo — tokeninfo does not
 * include them. Best effort: a failed, slow or unparseable reply only costs the
 * optional profile fields, never the sign-in.
 */
async function fetchGoogleUserInfo(
  accessToken: string,
): Promise<Pick<GoogleTokenInfo, "name" | "picture" | "email">> {
  let data: GoogleUserInfoResponse;
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return {};
    data = (await res.json()) as GoogleUserInfoResponse;
  } catch {
    return {};
  }
  if (!data || data.error) return {};

  return {
    email: verifiedGoogleEmail(data.email, data.email_verified),
    name: optionalNonEmptyString(data.name),
    picture: optionalNonEmptyString(data.picture),
  };
}

/**
 * Verify access token via Google tokeninfo and ensure azp/aud matches configured
 * client IDs in production. Fetches OpenID userinfo for display name when the
 * token includes profile scope.
 *
 * Token is sent in the POST body (not the query string) — Google rejects tokens
 * passed as query params on many endpoints.
 */
export async function verifyGoogleAccessToken(
  config: ConfigService<EnvironmentVariables, true>,
  accessToken: string,
): Promise<GoogleTokenInfo | null> {
  const trimmed = accessToken.trim();
  if (!trimmed) return null;

  const res = await fetch("https://oauth2.googleapis.com/tokeninfo", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ access_token: trimmed }),
    signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as GoogleTokenInfoResponse;

  if (data.error || !data.sub) return null;

  const allowed = getAllowedGoogleClientIds(config);
  const isProduction = config.get("NODE_ENV", { infer: true }) === NodeEnvironment.Production;
  if (isProduction && allowed.length === 0) {
    throw new GoogleAccessTokenConfigError(
      "GOOGLE_OAUTH_CLIENT_IDS or GOOGLE_OAUTH_WEB_CLIENT_ID is required in production for Google sign-in.",
    );
  }

  if (allowed.length > 0) {
    const clientId = (data.azp ?? data.aud)?.trim();
    if (!clientId || !allowed.includes(clientId)) {
      throw new GoogleAccessTokenAudienceError(clientId || undefined);
    }
  }

  const tokenEmail = verifiedGoogleEmail(data.email, data.email_verified);
  const profile = await fetchGoogleUserInfo(trimmed);

  return {
    sub: data.sub,
    email: profile.email ?? tokenEmail,
    name: profile.name ?? data.name,
    picture: profile.picture ?? data.picture,
  };
}
