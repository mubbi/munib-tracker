import { BadRequestException, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { EnvironmentVariables } from "../config/env.schema";
import { NodeEnvironment } from "../config/env.schema";

const logger = new Logger("OAuthRedirectAllowlist");

/**
 * Redirect URI of the shipped native apps' Facebook flow (`expo.scheme` +
 * `oauth2redirect`, see `apps/app/src/lib/auth/oauth-config.ts`). It is not a
 * web origin and cannot be claimed by a website, and released builds send it to
 * the generic OAuth routes, so those routes accept it even when an operator's
 * allowlist predates the check there.
 */
export const FIRST_PARTY_APP_REDIRECT_URI = "munib-tracker:/oauth2redirect";

export type RedirectUriCheckOptions = {
  /** Also accept {@link FIRST_PARTY_APP_REDIRECT_URI} (generic OAuth routes). */
  allowAppScheme?: boolean;
};

function getAllowedRedirectUris(config: ConfigService<EnvironmentVariables, true>): string[] {
  const raw = config.get("OAUTH_REDIRECT_URI_ALLOWLIST", { infer: true })?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function isProduction(config: ConfigService<EnvironmentVariables, true>): boolean {
  return config.get("NODE_ENV", { infer: true }) === NodeEnvironment.Production;
}

/** Reject OAuth redirect URIs not on the server allowlist (required in production). */
export function assertRedirectUriAllowed(
  config: ConfigService<EnvironmentVariables, true>,
  redirectUri: string,
  options: RedirectUriCheckOptions = {},
): void {
  const trimmed = redirectUri.trim();
  if (!trimmed) {
    throw new BadRequestException("redirectUri is required");
  }
  if (options.allowAppScheme && trimmed === FIRST_PARTY_APP_REDIRECT_URI) {
    return;
  }

  const allowed = getAllowedRedirectUris(config);
  if (isProduction(config) && allowed.length === 0) {
    // Operator detail stays in the server log; the caller gets a generic 400.
    logger.error(
      "OAUTH_REDIRECT_URI_ALLOWLIST is required in production (comma-separated redirect URIs).",
    );
    throw new BadRequestException("Sign-in is not available right now");
  }
  if (allowed.length > 0 && !allowed.includes(trimmed)) {
    throw new BadRequestException("Invalid redirect URI");
  }
}

/** Dashboard URL to return after Apple form_post callback (must match an allowed https origin). */
export function assertOAuthReturnUrlAllowed(
  config: ConfigService<EnvironmentVariables, true>,
  returnUrl: string,
): void {
  const trimmed = returnUrl.trim();
  if (!trimmed) {
    throw new BadRequestException("returnUrl is required");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException("Invalid return URL");
  }

  if (isProduction(config) && parsed.protocol !== "https:") {
    throw new BadRequestException("Invalid return URL");
  }

  const allowed = getAllowedRedirectUris(config).filter((u) => u.startsWith("https://"));
  if (allowed.length === 0) {
    // Production must pin the return origin: without an https allowlist entry
    // any https URL would pass, turning the Apple callback into an open redirect.
    if (isProduction(config)) {
      throw new BadRequestException("Invalid return URL");
    }
    return;
  }

  const ok = allowed.some((entry) => {
    try {
      return new URL(entry).origin === parsed.origin;
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw new BadRequestException("Invalid return URL");
  }
}
