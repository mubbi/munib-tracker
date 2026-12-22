/**
 * Expected (user-facing) action errors and how they reach the browser.
 *
 * Dependency-free so client components, server actions and pure helpers can all
 * import it. Next.js replaces the message of anything a server action *throws*
 * with a generic string in production, so expected failures travel as values:
 * - client-called server actions return an {@link ActionResult};
 * - inline `<form action>` closures redirect with `?error=<code>`, and the page
 *   maps the code back to a fixed message ({@link resolveActionErrorMessage}) —
 *   never echoing free text from the URL.
 * Anything else (DB down, bugs) keeps throwing to the route error boundary.
 */

export const ACTION_ERROR_MESSAGES = {
  forbidden: "You don't have permission to do that.",
  invalid_input: "Some of the submitted values are invalid. Check the form and try again.",
  not_found: "That record no longer exists.",
  invalid_email: "Enter a valid email address.",
  admin_exists: "An admin with that email already exists.",
  invalid_role: "Invalid admin role.",
  self_change: "You cannot change your own role or disable your own account.",
  last_super_admin: "Cannot demote or disable the last active super_admin.",
  invalid_platform: "Choose a supported platform.",
  invalid_version: "Versions must be in x.y.z format (e.g. 1.2.0).",
  invalid_version_order: "Versions must satisfy minimum hard ≤ minimum soft ≤ latest.",
  invalid_store_url: "Store URL must start with https://.",
  invalid_status: "Choose a valid status.",
  missing_fields: "Slug, title, and body are required.",
  invalid_slug: "Slug must be lowercase letters, numbers, and dashes (e.g. sync-help).",
  slug_exists: "That slug is already used by another canned reply.",
  test_push_throttled: "A test push was sent to this user in the last minute — please wait.",
  no_push_tokens: "This user has no push tokens registered.",
  invalid_message:
    "Enter a title (up to 50 characters) and a message (up to 500), and pick a link from the list.",
  account_closed: "This account was closed — it can't receive messages.",
  invalid_reply: "Write a reply (up to 1,000 characters) with a title of up to 50 characters.",
  invalid_banner:
    "Write a banner message (up to 280 characters) and pick a severity and valid platforms.",
  invalid_switch: "Unknown kill switch.",
  invalid_model_file: "That model file isn't in the app's pinned catalog.",
  invalid_model_sources:
    "Enter up to 5 https URLs, one per line, with no username or password in them.",
  model_source_unverified:
    "A new source didn't serve the exact pinned file (size and SHA-256 checked), or couldn't be reached. Nothing was saved — use Check sources to see which one.",
  unexpected: "Something went wrong. Please try again.",
} as const;

export type ActionErrorCode = keyof typeof ACTION_ERROR_MESSAGES;

function isActionErrorCode(value: unknown): value is ActionErrorCode {
  return typeof value === "string" && Object.hasOwn(ACTION_ERROR_MESSAGES, value);
}

/** Expected validation failure — its message is safe to show to the admin. */
export class AdminActionValidationError extends Error {
  readonly code: ActionErrorCode;
  constructor(message: string, code: ActionErrorCode = "invalid_input") {
    super(message);
    this.name = "AdminActionValidationError";
    this.code = code;
  }
}

/** Expected permission / guard failure — its message is safe to show to the admin. */
export class AdminActionForbiddenError extends Error {
  readonly code: ActionErrorCode;
  constructor(message = "Forbidden", code: ActionErrorCode = "forbidden") {
    super(message);
    this.name = "AdminActionForbiddenError";
    this.code = code;
  }
}

export function isExpectedActionError(
  error: unknown,
): error is AdminActionValidationError | AdminActionForbiddenError {
  return error instanceof AdminActionValidationError || error instanceof AdminActionForbiddenError;
}

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Turn an expected action error into `{ ok: false }`; rethrow everything else
 * (including Next's redirect/notFound control-flow errors) unchanged.
 */
export function toActionFailure(error: unknown): { ok: false; error: string } {
  if (isExpectedActionError(error)) {
    return { ok: false, error: error.message };
  }
  throw error;
}

/** Fixed code for an expected error, for `?error=` redirects. Unexpected errors → `null`. */
export function actionErrorCode(error: unknown): ActionErrorCode | null {
  if (!isExpectedActionError(error)) return null;
  return isActionErrorCode(error.code) ? error.code : "invalid_input";
}

/**
 * Message for a `?error=` query value. Unknown codes (hand-edited or phishing
 * links) collapse to the generic message — the URL text itself is never shown.
 */
export function resolveActionErrorMessage(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  return isActionErrorCode(value) ? ACTION_ERROR_MESSAGES[value] : ACTION_ERROR_MESSAGES.unexpected;
}

/** Generic message for any error (expected ones keep their text). */
export function formatActionError(error: unknown): string {
  return isExpectedActionError(error) ? error.message : ACTION_ERROR_MESSAGES.unexpected;
}
