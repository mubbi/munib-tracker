import * as Sentry from "@sentry/react-native";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";

const DEFAULT_SENTRY_DSN =
  "https://44c8e1f4e369865f4f92b56af570369f@o4511706220265472.ingest.us.sentry.io/4511706225180672";

const sentryDsn = (process.env.EXPO_PUBLIC_SENTRY_DSN ?? DEFAULT_SENTRY_DSN).trim();

/** True when running inside the Expo Go client (not a dev client or store build). */
function isExpoGoClient(): boolean {
  return Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
}

let initialized = false;

/**
 * Query / route params that carry one-time credentials: OAuth `code` + `state`
 * (`/oauth2redirect`, `/oauth/apple`), the kids link `token`, TV pairing `code`.
 * Navigation and fetch breadcrumbs record full URLs, so values are filtered.
 */
const SENSITIVE_PARAM_RE =
  /([?&#](?:code|state|token|access_token|id_token|refresh_token|code_verifier)=)[^&#\s]*/gi;
/**
 * Path segments that are bearer codes: TV pairing (`/auth/tv/pairing/<code>`)
 * and circle invites — the app route `/circle/join/<CODE>` and the API's
 * `/circles/join/<CODE>` preview.
 */
const SENSITIVE_PATH_RE = /(\/tv\/pairing\/|\/circles?\/join\/)[^/?#\s]+/gi;
/** Kids link (`mtl_…`) and child-session (`mtc_…`) tokens wherever they appear. */
const CHILD_TOKEN_RE = /\bmt[lc]_[A-Za-z0-9_-]+/g;
const SENSITIVE_KEY_RE =
  /^(?:code|state|token|access_?token|id_?token|refresh_?token|authorization)$/i;
const FILTERED = "[Filtered]";

/** Strip one-time credentials from a URL (or any string that embeds one). */
export function scrubSensitiveUrl(value: string): string {
  return value
    .replace(SENSITIVE_PARAM_RE, `$1${FILTERED}`)
    .replace(SENSITIVE_PATH_RE, `$1${FILTERED}`)
    .replace(CHILD_TOKEN_RE, FILTERED);
}

/** Nesting below this many levels is replaced, not walked. */
const SCRUB_MAX_DEPTH = 8;
/** Values visited per payload; the rest is dropped (a huge console arg). */
const SCRUB_MAX_NODES = 2000;
const TRUNCATED = "[Truncated]";
const CIRCULAR = "[Circular]";

type ScrubState = { nodes: number; ancestors: Set<object> };

/**
 * Scrub any breadcrumb / span value: strings through {@link scrubSensitiveUrl},
 * sensitive keys filtered, arrays and objects (incl. objects inside arrays —
 * console breadcrumbs keep their args in `data.arguments`) walked. Bounded by
 * depth and node count, and cycles become `[Circular]`, so a huge or cyclic
 * payload cannot hang the app. Anything not walked is replaced, never passed
 * through raw.
 */
function scrubValue(value: unknown, depth: number, state: ScrubState): unknown {
  if (typeof value === "string") return scrubSensitiveUrl(value);
  if (!value || typeof value !== "object") return value;
  if (depth >= SCRUB_MAX_DEPTH) return TRUNCATED;
  if (state.ancestors.has(value)) return CIRCULAR;
  state.ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      for (const item of value) {
        if (++state.nodes > SCRUB_MAX_NODES) {
          out.push(TRUNCATED);
          break;
        }
        out.push(scrubValue(item, depth + 1, state));
      }
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (++state.nodes > SCRUB_MAX_NODES) {
        out[key] = TRUNCATED;
        break;
      }
      out[key] = SENSITIVE_KEY_RE.test(key) ? FILTERED : scrubValue(item, depth + 1, state);
    }
    return out;
  } finally {
    state.ancestors.delete(value);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scrubData(data: Record<string, unknown>): Record<string, unknown> {
  const out = scrubValue(data, 0, { nodes: 0, ancestors: new Set() });
  return isRecord(out) ? out : {};
}

export function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  return {
    ...breadcrumb,
    ...(breadcrumb.message ? { message: scrubSensitiveUrl(breadcrumb.message) } : {}),
    ...(breadcrumb.data ? { data: scrubData(breadcrumb.data) } : {}),
  };
}

export function scrubEvent<E extends Sentry.ErrorEvent>(event: E): E {
  if (!event.request?.url && !event.request?.query_string) return event;
  const request = { ...event.request };
  if (request.url) request.url = scrubSensitiveUrl(request.url);
  if (typeof request.query_string === "string") {
    request.query_string = scrubSensitiveUrl(`?${request.query_string}`).slice(1);
  }
  return { ...event, request };
}

type ScrubbableSpan = { description?: string; data?: Record<string, unknown> };

function scrubSpan<S extends ScrubbableSpan>(span: S): S {
  return {
    ...span,
    ...(span.description ? { description: scrubSensitiveUrl(span.description) } : {}),
    ...(span.data ? { data: scrubData(span.data) } : {}),
  };
}

/**
 * Performance transactions carry full URLs too: HTTP span descriptions
 * (`GET https://api…/circles/join/<CODE>`), span `data["http.url" | "url"]`,
 * the trace context, the request and the transaction name.
 */
export function scrubTransaction<E extends Sentry.TransactionEvent>(event: E): E {
  const out: E = { ...event };
  if (out.transaction) out.transaction = scrubSensitiveUrl(out.transaction);
  if (out.spans) out.spans = out.spans.map(scrubSpan);
  const trace = out.contexts?.trace;
  if (trace) out.contexts = { ...out.contexts, trace: scrubSpan(trace) };
  if (out.request) {
    const request = { ...out.request };
    if (request.url) request.url = scrubSensitiveUrl(request.url);
    if (typeof request.query_string === "string") {
      request.query_string = scrubSensitiveUrl(`?${request.query_string}`).slice(1);
    }
    out.request = request;
  }
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  return out;
}

/**
 * True for an unhandled web error raised entirely inside numbered chunks
 * (`200.js`): scripts that browser extensions and injected widgets run in the
 * page. Our bundles are always `<name>-<hash>.js`, so no frame is ours.
 */
export function isInjectedScriptEvent(event: Sentry.ErrorEvent): boolean {
  const values = event.exception?.values ?? [];
  if (!values.some((value) => value.mechanism?.handled === false)) return false;
  const frames = values.flatMap((value) => value.stacktrace?.frames ?? []);
  return (
    frames.length > 0 && frames.every((frame) => /(?:^|\/)\d+\.js$/.test(frame.filename ?? ""))
  );
}

/**
 * NF-3.16 (D7): while a child session is active, Sentry keeps crash reports
 * only — no user id, no breadcrumbs, no performance transactions.
 */
let childSessionPrivacy = false;

export function setChildSessionPrivacy(active: boolean): void {
  childSessionPrivacy = active;
  if (active && initialized) Sentry.setUser(null);
}

export function isChildSessionPrivacyActive(): boolean {
  return childSessionPrivacy;
}

/**
 * Initialize Sentry as early as possible (before Expo Router loads).
 * Hooks global JS handlers, native crashes, and unhandled promise rejections.
 */
export function initSentry(): void {
  if (initialized || !sentryDsn) {
    return;
  }

  initialized = true;

  const runningInExpoGo = isExpoGoClient();
  const enabledInDev = process.env.EXPO_PUBLIC_SENTRY_ENABLED_IN_DEV === "true";
  const enabled = !__DEV__ || enabledInDev;

  Sentry.init({
    dsn: sentryDsn,
    // debug + enabled:false logs "Transport disabled" as ERROR in Expo LogBox.
    debug: enabled && __DEV__,
    enabled,
    environment: __DEV__ ? "development" : "production",
    release: `${Constants.expoConfig?.slug ?? "munib-tracker"}@${Constants.expoConfig?.version ?? "0.0.0"}`,
    tracesSampleRate: __DEV__ ? 1.0 : 0.2,
    attachStacktrace: true,
    integrations: [
      Sentry.expoRouterIntegration({
        enableTimeToInitialDisplay: !runningInExpoGo,
      }),
    ],
    enableNativeFramesTracking: !runningInExpoGo,
    beforeSend: (event) => {
      if (Platform.OS === "web" && isInjectedScriptEvent(event)) return null;
      if (!childSessionPrivacy) return scrubEvent(event);
      // Crash data only in child sessions: drop user, request and breadcrumbs.
      const { user: _user, request: _request, breadcrumbs: _crumbs, ...rest } = event;
      return rest;
    },
    beforeBreadcrumb: (breadcrumb) => (childSessionPrivacy ? null : scrubBreadcrumb(breadcrumb)),
    beforeSendTransaction: (event) => (childSessionPrivacy ? null : scrubTransaction(event)),
  });
}

export function captureAppException(
  error: unknown,
  context?: Parameters<typeof Sentry.captureException>[1],
): void {
  if (!initialized) {
    return;
  }
  Sentry.captureException(error, context);
}

export { Sentry };
