import {
  ApiError,
  type AuthSessionResponseDto,
  type AuthUserResponseDto,
  apiFetch,
  type SyncPullResponseDto,
  type SyncPushResponseDto,
  type SyncRecordDto,
  WEB_COOKIE_SESSION_TOKEN,
} from "@munib-tracker/api-client";

import { Platform } from "react-native";

import { apiAuthOptions } from "@/api/auth-options";

/**
 * Thin typed wrappers over the API. We call `apiFetch` directly (rather than the
 * generated hooks) because the generated request functions can't attach a JSON
 * body, and because we need per-request bearer tokens. Paths omit the `/api/v1`
 * prefix — `getApiBaseUrl()` already includes it. Orval-generated paths that
 * include `/api/v1` are normalized in `apiFetch` / `resolveApiUrl`.
 */

type OAuthPayload = {
  code?: string;
  idToken?: string;
  accessToken?: string;
  identityToken?: string;
  codeVerifier?: string;
  email?: string;
  displayName?: string;
  redirectUri?: string;
  /** Raw OIDC nonce whose SHA-256 was given to the provider (Apple native). */
  nonce?: string;
};

export type OAuthProvider = "google" | "apple" | "facebook";

export type WebAuthSessionResponse = {
  user: AuthUserResponseDto;
};

function isWebAuthSession(body: unknown): body is WebAuthSessionResponse {
  return (
    typeof body === "object" &&
    body != null &&
    "user" in body &&
    !("accessToken" in body) &&
    typeof (body as WebAuthSessionResponse).user === "object"
  );
}

/** Normalize native JWT body or web cookie `{ user }` into AuthSessionResponseDto. */
export function normalizeAuthSessionResponse(
  body: AuthSessionResponseDto | WebAuthSessionResponse,
): AuthSessionResponseDto {
  if (isWebAuthSession(body)) {
    return {
      accessToken: WEB_COOKIE_SESSION_TOKEN,
      accessTokenExpiresIn: 0,
      refreshToken: WEB_COOKIE_SESSION_TOKEN,
      accountType: body.user.accountType,
      userId: body.user.userId,
      provider: body.user.provider,
    };
  }
  return body;
}

/**
 * Creates or resumes the guest session for this device id.
 *
 * Web asks for a cookie session (`cookieSession: true`): the API sets HttpOnly
 * cookies and returns `{ user }`, normalised here to the `"cookie"` marker, so
 * no guest token ever reaches page JavaScript or storage. Native always gets
 * tokens (kept in the OS keychain). `cookieSession: false` forces the token
 * response on web, for a browser that does not send the cookies back.
 */
export async function requestGuestSession(
  deviceId: string,
  options: { cookieSession?: boolean } = {},
): Promise<AuthSessionResponseDto> {
  const cookieSession = options.cookieSession ?? Platform.OS === "web";
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: "/auth/guest",
    method: "POST",
    body: JSON.stringify(cookieSession ? { deviceId, cookieSession: true } : { deviceId }),
  });
  return normalizeAuthSessionResponse(body);
}

/**
 * Whether the browser really authenticates with the session cookies it was just
 * given (`GET /auth/me`, no token, no refresh-and-retry). `false` only for a
 * definite 401; any other failure (offline, 5xx) is thrown.
 */
export async function webCookieSessionWorks(): Promise<boolean> {
  try {
    await apiFetch<AuthUserResponseDto>(
      { url: "/auth/me", method: "GET" },
      { skipAuthRefresh: true },
    );
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return false;
    throw error;
  }
}

export async function completeOAuth(
  provider: OAuthProvider,
  payload: OAuthPayload,
): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: `/auth/oauth/${provider}`,
    method: "POST",
    body: JSON.stringify(payload),
  });
  return normalizeAuthSessionResponse(body);
}

/** Native Google: POST access token from on-device PKCE exchange. */
export async function authGoogle(accessToken: string): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: "/auth/google",
    method: "POST",
    body: JSON.stringify({ accessToken }),
  });
  return normalizeAuthSessionResponse(body);
}

/** Web Google: server-side code + PKCE exchange. */
export async function authGoogleOauth(payload: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: "/auth/google/oauth",
    method: "POST",
    body: JSON.stringify(payload),
  });
  return normalizeAuthSessionResponse(body);
}

/** Native Apple: identity token from expo-apple-authentication. */
export async function authApple(payload: {
  identityToken: string;
  displayName?: string;
  /** Raw nonce; the identity token carries its SHA-256 (replay binding). */
  nonce?: string;
}): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: "/auth/apple",
    method: "POST",
    body: JSON.stringify(payload),
  });
  return normalizeAuthSessionResponse(body);
}

/** Android / non-web Apple OAuth code exchange. */
export async function authAppleOauth(payload: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
  displayName?: string;
}): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>({
    url: "/auth/apple/oauth",
    method: "POST",
    body: JSON.stringify(payload),
  });
  return normalizeAuthSessionResponse(body);
}

/** Web Apple: store PKCE session cookie before navigating to Apple authorize. */
export function authAppleOauthSession(payload: {
  codeVerifier: string;
  redirectUri: string;
  returnUrl: string;
  /** OAuth `state` of the authorize request; the API checks Apple echoes it. */
  state?: string;
}): Promise<void> {
  return apiFetch<void>({
    url: "/auth/apple/oauth/session",
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function linkAccount(
  accessToken: string,
  provider: OAuthProvider,
  payload: OAuthPayload,
): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>(
    { url: "/auth/link", method: "POST", body: JSON.stringify({ provider, ...payload }) },
    apiAuthOptions(accessToken),
  );
  return normalizeAuthSessionResponse(body);
}

export async function refreshSession(refreshToken: string): Promise<AuthSessionResponseDto> {
  const body = await apiFetch<AuthSessionResponseDto | WebAuthSessionResponse>(
    {
      url: "/auth/refresh",
      method: "POST",
      body: JSON.stringify(refreshToken === WEB_COOKIE_SESSION_TOKEN ? {} : { refreshToken }),
    },
    // Never recurse into the token refresher from the refresh call itself.
    { skipAuthRefresh: true },
  );
  return normalizeAuthSessionResponse(body);
}

export function getCurrentUser(accessToken: string): Promise<AuthUserResponseDto> {
  return apiFetch<AuthUserResponseDto>(
    { url: "/auth/me", method: "GET" },
    apiAuthOptions(accessToken),
  );
}

export function logout(accessToken: string): Promise<void> {
  return apiFetch<void>(
    { url: "/auth/logout", method: "POST" },
    // Ending the session — do not try to refresh a dying/expired access token.
    { ...apiAuthOptions(accessToken), skipAuthRefresh: true },
  );
}

/** Closes the current account, wipes server data, and tombstones the identity. */
export function deleteAccount(
  accessToken: string,
  body: {
    confirmation: "DELETE";
    primaryReason: string;
    details?: string;
  },
): Promise<void> {
  return apiFetch<void>(
    {
      url: "/auth/delete-account",
      method: "POST",
      body: JSON.stringify(body),
    },
    apiAuthOptions(accessToken),
  );
}

/**
 * Clears cloud app data while preserving the current account and session.
 * Resolves to the server's reset time; older servers answer 204 (undefined).
 */
export function resetAppData(accessToken: string): Promise<{ resetAt?: string } | undefined> {
  return apiFetch<{ resetAt?: string } | undefined>(
    {
      url: "/auth/reset-app-data",
      method: "POST",
      body: JSON.stringify({ confirmation: "RESET" }),
    },
    apiAuthOptions(accessToken),
  );
}

export type TvPairingCreateResponse = {
  code: string;
  displayCode: string;
  expiresAt: number;
  claimUrl: string;
  /**
   * TV-only poll credential. Never render it, log it or put it in the QR: the
   * code on screen is public, this is what proves the poller is the TV.
   * Absent when the API predates poll secrets.
   */
  pollSecret?: string;
};

export type TvPairingStatusResponse = {
  status: "pending" | "ready" | "expired";
  session?: AuthSessionResponseDto;
};

/**
 * TV: create a companion pairing code + claim URL for QR login. Asks the API
 * for a poll secret so the displayed code alone cannot collect the session.
 */
export function createTvPairing(): Promise<TvPairingCreateResponse> {
  return apiFetch<TvPairingCreateResponse>({
    url: "/auth/tv/pairing",
    method: "POST",
    body: JSON.stringify({ pollSecret: true }),
  });
}

/**
 * TV: poll until the phone claims the pairing (returns a one-shot session).
 * With a `pollSecret` the secret-checked route is used; without one (an API
 * that predates poll secrets) it falls back to the code-only route.
 */
export function pollTvPairing(code: string, pollSecret?: string): Promise<TvPairingStatusResponse> {
  if (pollSecret) {
    return apiFetch<TvPairingStatusResponse>({
      url: "/auth/tv/pairing/poll",
      method: "POST",
      body: JSON.stringify({ code, pollSecret }),
    });
  }
  return apiFetch<TvPairingStatusResponse>({
    url: `/auth/tv/pairing/${encodeURIComponent(code)}`,
    method: "GET",
  });
}

/** Phone: claim a TV pairing after the user is signed in with a linked account. */
export function claimTvPairing(accessToken: string, code: string): Promise<void> {
  return apiFetch<void>(
    {
      url: "/auth/tv/pairing/claim",
      method: "POST",
      body: JSON.stringify({ code }),
    },
    apiAuthOptions(accessToken),
  );
}

/**
 * Pull changes written on the server since `since` (the `serverTime` of the
 * last completed pull; omit for a full pull). With `page` the pull is paged:
 * repeat with `cursor: response.nextCursor` until none is returned.
 */
export function syncPull(
  accessToken: string,
  since?: string,
  page?: { limit: number; cursor?: string },
): Promise<SyncPullResponseDto> {
  const params: string[] = [];
  if (since) params.push(`since=${encodeURIComponent(since)}`);
  if (page) {
    params.push(`limit=${page.limit}`);
    if (page.cursor) params.push(`cursor=${encodeURIComponent(page.cursor)}`);
  }
  const query = params.length ? `?${params.join("&")}` : "";
  return apiFetch<SyncPullResponseDto>(
    { url: `/sync/pull${query}`, method: "GET" },
    apiAuthOptions(accessToken),
  );
}

export function syncPush(
  accessToken: string,
  records: SyncRecordDto[],
): Promise<SyncPushResponseDto> {
  return apiFetch<SyncPushResponseDto>(
    // The server DTO field is `changes` (SyncPushDto.changes) — the payload key
    // must match or the ValidationPipe rejects every push.
    { url: "/sync/push", method: "POST", body: JSON.stringify({ changes: records }) },
    apiAuthOptions(accessToken),
  );
}
