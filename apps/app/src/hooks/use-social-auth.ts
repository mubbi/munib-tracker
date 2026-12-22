import * as AuthSession from "expo-auth-session";
import * as Linking from "expo-linking";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";

import { WEB_COOKIE_SESSION_TOKEN } from "@/api/auth-options";
import { authAppleOauthSession, type OAuthProvider } from "@/api/endpoints";
import { attempt } from "@/lib/attempt";
import { isAppleAuthAvailable, signInWithAppleNative } from "@/lib/auth/appleAuth";
import {
  getAppleOAuthReturnUrl,
  getAppleRedirectUri,
  getAppleServicesId,
  getFacebookAppId,
  getFacebookRedirectUri,
  getGoogleRedirectUri,
  isAppleConfigured,
  isFacebookConfigured,
  isGoogleConfigured,
  resolveGoogleClientId,
} from "@/lib/auth/oauth-config";
import {
  clearAppleAuthorizationCodeExchangeGuard,
  getOrCreateAppleOAuthExchange,
  shouldSkipAppleAuthorizationCodeExchange,
} from "@/lib/oauth/apple-oauth-exchange-guard";
import {
  exchangeGoogleCodeAndClearPending,
  GOOGLE_DISCOVERY,
} from "@/lib/oauth/complete-google-oauth";
import { clearGoogleAuthorizationCodeExchangeGuard } from "@/lib/oauth/google-oauth-exchange-guard";
import {
  clearAppleOAuthPendingSession,
  clearGoogleOAuthPendingSession,
  loadAppleOAuthPendingSession,
  loadGoogleOAuthPendingSession,
  saveAppleOAuthPendingSession,
  saveGoogleOAuthPendingSession,
} from "@/lib/oauth/oauth-pending";
import { parseAppleOAuthReturnUrl, parseOAuthReturnUrl } from "@/lib/oauth/parse-oauth-return-url";
import { useAuth } from "@/providers/auth-provider";

/** Thrown when the user dismisses the provider sheet — callers should stay silent. */
export const OAUTH_CANCELLED = "cancelled";

/** Module-level loader: an `import()` inside the hook stops the React Compiler. */
const loadEndpoints = () => import("@/api/endpoints");

/**
 * Static discovery documents — `AuthSession.useAutoDiscovery` fetches the issuer's
 * openid-configuration on mount with no rejection handler, so opening Account offline
 * raised an unhandled "fetch failed: Unable to resolve host" (Sentry REACT-NATIVE-W).
 */
export const APPLE_DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: "https://appleid.apple.com/auth/authorize",
  tokenEndpoint: "https://appleid.apple.com/auth/token",
  revocationEndpoint: "https://appleid.apple.com/auth/revoke",
};

const FACEBOOK_DISCOVERY: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: "https://www.facebook.com/v18.0/dialog/oauth",
  tokenEndpoint: "https://graph.facebook.com/v18.0/oauth/access_token",
};

function appleDisplayName(
  fullName?: { givenName?: string | null; familyName?: string | null } | null,
): string | undefined {
  const parts = [fullName?.givenName, fullName?.familyName].map((p) => p?.trim()).filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

function isNativeAppleCancel(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error) {
    if ((error as { code?: unknown }).code === "ERR_REQUEST_CANCELED") return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /cancel/i.test(message);
}

/**
 * Runs Google / Apple / Facebook OAuth with platform-specific flows matching
 * the Expense Trail sample: native Google on-device exchange, native Apple
 * identity token, web Google code→API, Apple form_post on web, HTTPS App Links
 * for Android Apple.
 */
export function useSocialAuth() {
  const { isGuest, linkProvider, signInWithProvider, completeSocialSession, applySessionDto } =
    useAuth();
  const [busy, setBusy] = useState<OAuthProvider | null>(null);
  // Optimistic on iOS so the Apple button is visible before isAvailableAsync settles.
  // Corrected in the effect below when the OS reports otherwise.
  const [appleNativeAvailable, setAppleNativeAvailable] = useState(Platform.OS === "ios");

  const googleClientId = useMemo(() => resolveGoogleClientId(), []);
  const googleRedirectUri = useMemo(() => getGoogleRedirectUri(), []);
  const appleServicesId = useMemo(() => getAppleServicesId(), []);
  const appleRedirectUri = useMemo(() => getAppleRedirectUri(), []);
  const facebookAppId = useMemo(() => getFacebookAppId(), []);
  const facebookRedirectUri = useMemo(() => getFacebookRedirectUri(), []);

  const [googleRequest, googleResponse, googlePromptAsync] = AuthSession.useAuthRequest(
    {
      clientId: googleClientId || "__missing_google_client__",
      redirectUri: googleRedirectUri,
      scopes: ["openid", "profile", "email"],
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
    },
    GOOGLE_DISCOVERY,
  );

  /** Expense Trail pattern: resolve sign-in from auth-session response, not only `promptAsync`. */
  const googlePendingRef = useRef<{
    resolve: () => void;
    reject: (err: Error) => void;
  } | null>(null);
  /** Verifier captured when prompting — avoids PKCE mismatch if the request is recreated. */
  const googlePkceVerifierRef = useRef<string | null>(null);

  const applePendingRef = useRef<{
    resolve: () => void;
    reject: (err: Error) => void;
  } | null>(null);
  const applePkceVerifierRef = useRef<string | null>(null);

  const appleAuthRequestConfig = useMemo(
    () =>
      Platform.OS === "web"
        ? {
            clientId: appleServicesId || "__missing_apple_services_id__",
            redirectUri: appleRedirectUri,
            scopes: ["email", "name"] as string[],
            extraParams: { response_mode: "form_post" },
            responseType: AuthSession.ResponseType.Code,
            usePKCE: true,
          }
        : {
            clientId: appleServicesId || "__missing_apple_services_id__",
            redirectUri: appleRedirectUri,
            scopes: [] as string[],
            responseType: AuthSession.ResponseType.Code,
            usePKCE: true,
          },
    [appleRedirectUri, appleServicesId],
  );

  const [appleRequest, appleResponse, applePromptAsync] = AuthSession.useAuthRequest(
    appleAuthRequestConfig,
    APPLE_DISCOVERY,
  );

  const [facebookRequest, , facebookPromptAsync] = AuthSession.useAuthRequest(
    {
      clientId: facebookAppId || "__missing_facebook_app__",
      redirectUri: facebookRedirectUri,
      scopes: ["public_profile", "email"],
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
      extraParams: { display: "popup" },
    },
    FACEBOOK_DISCOVERY,
  );

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    void isAppleAuthAvailable().then(setAppleNativeAvailable);
  }, []);

  const googleConfigured = isGoogleConfigured();
  const appleConfigured = isAppleConfigured(appleNativeAvailable);
  const facebookConfigured = isFacebookConfigured();

  const resumeGoogleFromUrl = useCallback(
    async (returnUrl: string): Promise<"success" | "skipped" | "failed"> => {
      const parsed = parseOAuthReturnUrl(returnUrl);
      if (!parsed) return "skipped";
      const pending = await loadGoogleOAuthPendingSession();
      if (!pending) return "skipped";
      // Google always echoes `state`: a return without it is not ours (e.g. a
      // crafted `…/oauth2redirect?code=` link) — ignore it, keep the pending login.
      if (!parsed.state) return "skipped";
      if (parsed.state !== pending.state) {
        await clearGoogleOAuthPendingSession();
        return "failed";
      }
      const outcome = await attempt(async (): Promise<"success" | "skipped"> => {
        const accessToken = await exchangeGoogleCodeAndClearPending(pending, parsed.code);
        if (!accessToken) return "skipped";
        await completeSocialSession("google", "accessToken", { accessToken });
        googlePkceVerifierRef.current = null;
        const waiter = googlePendingRef.current;
        if (waiter) {
          waiter.resolve();
          googlePendingRef.current = null;
        }
        return "success";
      });
      if (outcome.ok) return outcome.value;
      const error = outcome.error;
      await clearGoogleOAuthPendingSession();
      googlePkceVerifierRef.current = null;
      const waiter = googlePendingRef.current;
      if (waiter) {
        waiter.reject(error instanceof Error ? error : new Error(String(error)));
        googlePendingRef.current = null;
      }
      return "failed";
    },
    [completeSocialSession],
  );

  const resumeAppleFromUrl = useCallback(
    async (returnUrl: string): Promise<"success" | "skipped" | "failed"> => {
      const parsed = parseAppleOAuthReturnUrl(returnUrl);
      if (!parsed) return "skipped";
      if (shouldSkipAppleAuthorizationCodeExchange(parsed.code)) return "skipped";
      const pending = await loadAppleOAuthPendingSession();
      if (!pending) return "skipped";
      // Apple echoes `state` too; never exchange a code that can't be tied to our request.
      if (!parsed.state) return "skipped";
      if (parsed.state !== pending.state) {
        await clearAppleOAuthPendingSession();
        return "failed";
      }
      const outcome = await attempt(async (): Promise<"success" | "skipped"> => {
        const exchanged = await getOrCreateAppleOAuthExchange(parsed.code, async () => {
          await completeSocialSession("apple", "appleOauth", {
            code: parsed.code,
            redirectUri: pending.redirectUri,
            codeVerifier: pending.codeVerifier,
          });
        });
        if (exchanged === null) return "skipped";
        await clearAppleOAuthPendingSession();
        applePkceVerifierRef.current = null;
        const waiter = applePendingRef.current;
        if (waiter) {
          waiter.resolve();
          applePendingRef.current = null;
        }
        return "success";
      });
      if (outcome.ok) return outcome.value;
      await clearAppleOAuthPendingSession();
      applePkceVerifierRef.current = null;
      const waiter = applePendingRef.current;
      if (waiter) {
        waiter.reject(new Error("Apple sign-in failed."));
        applePendingRef.current = null;
      }
      return "failed";
    },
    [completeSocialSession],
  );

  useEffect(() => {
    if (Platform.OS === "web") return;
    const onUrl = ({ url }: { url: string }) => {
      void resumeGoogleFromUrl(url);
      void resumeAppleFromUrl(url);
    };
    const sub = Linking.addEventListener("url", onUrl);
    void Linking.getInitialURL().then((url) => {
      if (url) onUrl({ url });
    });
    return () => sub.remove();
  }, [resumeAppleFromUrl, resumeGoogleFromUrl]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("apple_oauth") !== "success") return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    let cancelled = false;
    // A failure leaves the user signed out; they can retry.
    void attempt(async () => {
      const { refreshSession } = await loadEndpoints();
      const dto = await refreshSession(WEB_COOKIE_SESSION_TOKEN);
      if (!cancelled) await applySessionDto(dto);
    });
    return () => {
      cancelled = true;
    };
  }, [applySessionDto]);

  /**
   * Complete Google OAuth from the auth-session response (Expense Trail /
   * expo-auth-session pattern). `maybeCompleteAuthSession` closes the web popup
   * and populates `googleResponse`; we exchange the code here.
   */
  useEffect(() => {
    if (!googleResponse) return;
    const waiter = googlePendingRef.current;

    if (googleResponse.type === "success" && googleResponse.params?.code) {
      const code = googleResponse.params.code.trim();
      if (!code) return;

      const codeVerifier =
        googlePkceVerifierRef.current?.trim() || googleRequest?.codeVerifier?.trim() || "";
      if (!codeVerifier) {
        if (waiter) {
          waiter.reject(new Error("Sign-in lost PKCE verifier; try again."));
          googlePendingRef.current = null;
        }
        return;
      }

      void (async () => {
        const outcome = await attempt(async () => {
          if (Platform.OS === "web") {
            await clearGoogleOAuthPendingSession();
            await completeSocialSession("google", "googleOauth", {
              code,
              redirectUri: googleRedirectUri,
              codeVerifier,
            });
          } else {
            const accessToken = await exchangeGoogleCodeAndClearPending(
              {
                codeVerifier,
                redirectUri: googleRedirectUri,
                clientId: googleClientId.trim(),
                state: googleRequest?.state?.trim() ?? "",
              },
              code,
            );
            if (!accessToken) return;
            await completeSocialSession("google", "accessToken", { accessToken });
          }
          googlePkceVerifierRef.current = null;
          if (waiter) {
            waiter.resolve();
            googlePendingRef.current = null;
          }
        });
        if (outcome.ok) return;
        const error = outcome.error;
        googlePkceVerifierRef.current = null;
        await clearGoogleOAuthPendingSession();
        if (waiter) {
          waiter.reject(error instanceof Error ? error : new Error(String(error)));
          googlePendingRef.current = null;
        }
      })();
      return;
    }

    if (
      googleResponse.type === "cancel" ||
      googleResponse.type === "dismiss" ||
      googleResponse.type === "error"
    ) {
      googlePkceVerifierRef.current = null;
      // Android Custom Tab often returns dismiss before Linking; oauth2redirect completes sign-in.
      if (Platform.OS === "android") return;
      void clearGoogleOAuthPendingSession();
      if (waiter) {
        waiter.reject(new Error(OAUTH_CANCELLED));
        googlePendingRef.current = null;
      }
    }
  }, [completeSocialSession, googleClientId, googleRedirectUri, googleRequest, googleResponse]);

  /**
   * Native Apple OAuth (Android + iOS Services ID fallback): complete from
   * `appleResponse`. Web uses form_post → API callback (handled separately).
   * Android dismiss must not clear PKCE pending — App Link may still arrive.
   */
  useEffect(() => {
    if (Platform.OS === "web") return;
    if (!appleResponse) return;
    const waiter = applePendingRef.current;

    if (appleResponse.type === "success" && appleResponse.params?.code) {
      const code = appleResponse.params.code.trim();
      if (!code || shouldSkipAppleAuthorizationCodeExchange(code)) return;

      const codeVerifier =
        applePkceVerifierRef.current?.trim() || appleRequest?.codeVerifier?.trim() || "";
      if (!codeVerifier) {
        if (waiter) {
          waiter.reject(new Error("Sign-in lost PKCE verifier; try again."));
          applePendingRef.current = null;
        }
        return;
      }

      void (async () => {
        const outcome = await attempt(async () => {
          const exchanged = await getOrCreateAppleOAuthExchange(code, async () => {
            await completeSocialSession("apple", "appleOauth", {
              code,
              redirectUri: appleRedirectUri,
              codeVerifier,
            });
          });
          if (exchanged === null) return;
          await clearAppleOAuthPendingSession();
          applePkceVerifierRef.current = null;
          if (waiter) {
            waiter.resolve();
            applePendingRef.current = null;
          }
        });
        if (outcome.ok) return;
        const error = outcome.error;
        applePkceVerifierRef.current = null;
        await clearAppleOAuthPendingSession();
        if (waiter) {
          waiter.reject(error instanceof Error ? error : new Error(String(error)));
          applePendingRef.current = null;
        }
      })();
      return;
    }

    if (
      appleResponse.type === "cancel" ||
      appleResponse.type === "dismiss" ||
      appleResponse.type === "error"
    ) {
      applePkceVerifierRef.current = null;
      // Android Custom Tab often returns dismiss before the App Link lands.
      if (Platform.OS === "android") return;
      void clearAppleOAuthPendingSession();
      if (waiter) {
        waiter.reject(new Error(OAUTH_CANCELLED));
        applePendingRef.current = null;
      }
    }
  }, [appleRedirectUri, appleRequest, appleResponse, completeSocialSession]);

  const signInGoogle = useCallback(
    async (returnTo?: string) => {
      if (!googleConfigured || !googleRequest) {
        throw new Error("Google sign-in is not configured yet.");
      }
      const codeVerifier = googleRequest.codeVerifier?.trim() ?? "";
      const state = googleRequest.state?.trim() ?? "";
      if (!codeVerifier || !state) {
        throw new Error("Sign-in is not ready yet; try again.");
      }

      clearGoogleAuthorizationCodeExchangeGuard();
      await saveGoogleOAuthPendingSession({
        codeVerifier,
        redirectUri: googleRedirectUri,
        clientId: googleClientId.trim(),
        state,
        ...(returnTo ? { returnTo } : {}),
      });

      googlePkceVerifierRef.current = codeVerifier;
      const promise = new Promise<void>((resolve, reject) => {
        googlePendingRef.current = { resolve, reject };
      });
      await googlePromptAsync(Platform.OS === "android" ? { showInRecents: true } : undefined);
      return promise;
    },
    [googleClientId, googleConfigured, googlePromptAsync, googleRedirectUri, googleRequest],
  );

  const signInApple = useCallback(
    async (returnTo?: string) => {
      if (!appleConfigured) {
        throw new Error("Apple sign-in is not configured yet.");
      }

      if (Platform.OS === "ios" && appleNativeAvailable) {
        const native = await attempt(async () => {
          const credential = await signInWithAppleNative();
          const identityToken = credential.identityToken?.trim();
          if (!identityToken) {
            throw new Error("Apple did not return an identity token.");
          }
          await completeSocialSession("apple", "identityToken", {
            identityToken,
            displayName: appleDisplayName(credential.fullName),
            ...(credential.nonce ? { nonce: credential.nonce } : {}),
          });
        });
        if (native.ok) return;
        if (isNativeAppleCancel(native.error)) throw new Error(OAUTH_CANCELLED);
        throw native.error;
      }

      if (!appleServicesId || !appleRequest) {
        throw new Error("Apple sign-in is not configured yet.");
      }

      const codeVerifier = appleRequest.codeVerifier?.trim() ?? "";
      const state = appleRequest.state?.trim() ?? "";
      if (!codeVerifier) {
        throw new Error("Sign-in is not ready yet; try again.");
      }

      if (Platform.OS === "web") {
        await authAppleOauthSession({
          codeVerifier,
          redirectUri: appleRedirectUri,
          returnUrl: getAppleOAuthReturnUrl(),
          // Bound into the sealed session cookie on the API and checked against
          // the `state` Apple echoes in its form_post.
          ...(state ? { state } : {}),
        });
        const authUrl = await appleRequest.makeAuthUrlAsync(APPLE_DISCOVERY);
        if (typeof window !== "undefined") {
          window.location.assign(authUrl);
        }
        return;
      }

      if (!state) {
        throw new Error("Sign-in is not ready yet; try again.");
      }

      clearAppleAuthorizationCodeExchangeGuard();
      await saveAppleOAuthPendingSession({
        codeVerifier,
        redirectUri: appleRedirectUri,
        state,
        ...(returnTo ? { returnTo } : {}),
      });

      applePkceVerifierRef.current = codeVerifier;
      const promise = new Promise<void>((resolve, reject) => {
        applePendingRef.current = { resolve, reject };
      });
      await applePromptAsync(Platform.OS === "android" ? { showInRecents: true } : undefined);
      return promise;
    },
    [
      appleConfigured,
      appleNativeAvailable,
      applePromptAsync,
      appleRedirectUri,
      appleRequest,
      appleServicesId,
      completeSocialSession,
    ],
  );

  const signInFacebook = useCallback(async () => {
    if (!facebookConfigured || !facebookRequest) {
      throw new Error("Facebook sign-in is not configured yet.");
    }
    const result = await facebookPromptAsync();
    if (result.type === "cancel" || result.type === "dismiss") {
      throw new Error(OAUTH_CANCELLED);
    }
    if (result.type !== "success") {
      throw new Error("Sign-in was not completed.");
    }
    const code = result.params.code?.trim();
    if (!code) {
      throw new Error("The provider did not return an authorization code.");
    }
    await (isGuest
      ? linkProvider("facebook", {
          code,
          codeVerifier: facebookRequest.codeVerifier,
          redirectUri: facebookRedirectUri,
        })
      : signInWithProvider("facebook", {
          code,
          codeVerifier: facebookRequest.codeVerifier,
          redirectUri: facebookRedirectUri,
        }));
  }, [
    facebookConfigured,
    facebookPromptAsync,
    facebookRedirectUri,
    facebookRequest,
    isGuest,
    linkProvider,
    signInWithProvider,
  ]);

  const signIn = useCallback(
    async (provider: OAuthProvider, options?: { returnTo?: string }) => {
      setBusy(provider);
      const result = await attempt(async () => {
        switch (provider) {
          case "google":
            await signInGoogle(options?.returnTo);
            break;
          case "apple":
            await signInApple(options?.returnTo);
            break;
          case "facebook":
            await signInFacebook();
            break;
          default:
            throw new Error(`${provider} sign-in is not available yet.`);
        }
      });
      setBusy(null);
      if (!result.ok) throw result.error;
    },
    [signInApple, signInFacebook, signInGoogle],
  );

  return {
    signIn,
    busy,
    googleConfigured,
    appleConfigured,
    facebookConfigured,
    resumeGoogleFromUrl,
    resumeAppleFromUrl,
  };
}
