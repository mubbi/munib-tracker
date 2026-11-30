# Remediation Report

Engineering audit of 2026-11-30. This document records what was changed in response to the audit findings, how each change was checked, and what an operator must know before deploying. Open items are in [`REMAINING_ISSUES.md`](REMAINING_ISSUES.md). The findings themselves are in [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md), [`CODE_QUALITY_REPORT.md`](CODE_QUALITY_REPORT.md), [`PERFORMANCE_AUDIT.md`](PERFORMANCE_AUDIT.md) and [`BACKGROUND_JOBS_AND_NOTIFICATIONS.md`](BACKGROUND_JOBS_AND_NOTIFICATIONS.md); finding IDs are used unchanged here.

## 1. Summary

- **Scope.** All four applications (`apps/app`, `apps/api`, `apps/admin`, `apps/marketing-web`), the shared packages, CI and dependency configuration, and the two out-of-workspace tools.
- **State of the work.** Everything described here is **uncommitted** in the working tree on branch `develop`. That tree also contains uncommitted work from other sessions that is not part of this audit. Nothing was committed, pushed, deployed or published.
- **What "verified" means in this report.** Each workstream ran type-checks, linting and the test suites for the code it touched, and reported the results quoted below. Tests run against mocks and in-memory SQLite. Nothing was run against a real PostgreSQL or Redis instance, a deployed environment, a push provider, or a physical device or simulator. No Swift or Kotlin was compiled. The machine was heavily loaded by parallel work, so several runs passed only with fewer workers or longer timeouts; those cases are stated.
- **A full monorepo verification run is recorded in section 8.**

### Outcome by severity

149 findings were tracked in [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md). Outcomes are taken from the fix agents' reports.

| Severity      | Fixed   | Partially fixed | Open  | No action needed | Total   |
| ------------- | ------- | --------------- | ----- | ---------------- | ------- |
| High          | 7       | 0               | 0     | 0                | 7       |
| Medium        | 35      | 4               | 0     | 0                | 39      |
| Low to Medium | 2       | 1               | 0     | 0                | 3       |
| Low           | 56      | 12              | 3     | 0                | 71      |
| Info          | 15      | 2               | 6     | 6                | 29      |
| **Total**     | **115** | **19**          | **9** | **6**            | **149** |

"Fixed" includes fixes whose native part is written but not compiled (marked "untested on device" in the status columns) and fixes that carry a stated limit. "Partially fixed" rows say what remains. The audit found no Critical findings. The seven High findings were DB-1, MOB-Q-1 to MOB-Q-5 and PKG-1.

## 2. Changes by workstream

### 2.1 Marketing site and tools

| Finding | Change                                                                                                                                                                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MKT-1   | A `Content-Security-Policy-Report-Only` header with `default-src` and `script-src` was added in [`next.config.ts`](../../apps/marketing-web/next.config.ts). The enforced policy is unchanged. No nonces (the site uses cache components).                                                                                |
| MKT-2   | Contact rate limiting is now one transaction: advisory locks on email then IP, both counts, then the insert (`insertContactMessageWithinLimits` in `src/lib/contact-messages.ts`). IPv6 addresses are keyed by /64 (`src/lib/client-ip.ts`). An unknown IP no longer skips the check; it shares one bucket of 20 per day. |
| MKT-3   | The 32 KB body cap is enforced while streaming, in bytes.                                                                                                                                                                                                                                                                 |
| MKT-5   | Owner decision: `includeSubDomains; preload` added to HSTS on the marketing site, the admin console and the Expo web host (`apps/app/vercel.json`, which previously had no HSTS header).                                                                                                                                  |
| MKT-6   | Owner decision: Consent Mode v2 kept; page views now send the pathname only, without query string or hash (`src/lib/gtag.ts`).                                                                                                                                                                                            |
| MKT-7   | GitHub contributor `html_url` and `avatar_url` are host-validated; failing entries are dropped.                                                                                                                                                                                                                           |
| TOOL-1  | The screenshot studio dev server binds to `127.0.0.1`.                                                                                                                                                                                                                                                                    |

- **Tests added.** `next-config.test.ts`, `client-ip.test.ts`, `contact-messages.test.ts`, `route.test.ts`, `github-contributors.test.ts`, `gtag.test.ts`. One existing test ("skips the per-IP limit when the IP is unknown") encoded the finding and was replaced by its opposite.
- **Verification reported.** Type-check, Biome and the production build passed in the first round. Tests: 45 files, 532 tests pass at `--maxWorkers=2`; runs at default or three workers hit Vitest worker-start timeouts under machine load. The production build was not re-run after the HSTS and analytics changes. The advisory-lock transaction is tested against a mock only.

### 2.2 CI, dependencies and secrets hygiene

| Finding  | Change                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI-1     | Every third-party action in `.github/workflows/` is pinned to a commit SHA with the version as a comment (same versions as before).                                                                            |
| CI-2     | `timeout-minutes` on every job; a non-cancelling concurrency group on `release-please.yml`.                                                                                                                    |
| CI-3     | `format-expo-app-json` only selects `release-please--*` branches, checks out with `persist-credentials: false`, and runs the same Biome version as the repo root.                                              |
| DEP-1    | New `.github/dependabot.yml` (actions, the pnpm workspace, the two tools); `pnpm audit --prod --audit-level high` added as a step in the existing `verify` job (no new job).                                   |
| DEP-2    | Unreferenced `patches/brace-expansion@5.0.9.patch` deleted.                                                                                                                                                    |
| DEP-3    | Overlapping overrides collapsed; two overrides that matched nothing (`decode-uri-component`, `joi`) removed. Resolved versions in the lockfile did not change.                                                 |
| DEP-4    | A comment above each `patchedDependencies` entry in `pnpm-workspace.yaml`.                                                                                                                                     |
| DEP-6    | `@vitejs/plugin-react` removed from marketing-web. `expo-device-hub` removal was approved by the owner and is applied at the final install.                                                                    |
| SECRET-2 | `.gitignore` now covers `*.pem`, `*.pfx`, service-account and Play upload JSON patterns.                                                                                                                       |
| DEPLOY-1 | New [`apps/api/scripts/run-migrations.mjs`](../../apps/api/scripts/run-migrations.mjs): on Vercel, migrations run only for production builds unless `RUN_MIGRATIONS=1`. Outside Vercel behaviour is unchanged. |
| DEPLOY-2 | pnpm version corrected in the docs.                                                                                                                                                                            |

- **Audit baseline.** `pnpm audit` and `pnpm audit --prod` reported 0 advisories across 2,130 dependencies. No real secret was found in tracked files; the full-history content scan did not complete.
- **Verification reported.** Workflow, Dependabot and workspace YAML parse; `pnpm install --frozen-lockfile --lockfile-only` passed. Workflows were not linted with actionlint, and the release-please job change cannot be exercised without a real release run. The migration guard has a 6-case unit test.

### 2.3 Shared packages

All 21 PKG findings were handled; see the status columns for the four partial ones (PKG-7, PKG-10, PKG-14, PKG-15, PKG-16).

- **PKG-1 (High).** `isValidWebPushSubscription` in [`packages/shared/src/admin-broadcasts.ts`](../../packages/shared/src/admin-broadcasts.ts) now enforces a push-service host allowlist (`WEB_PUSH_SERVICE_HOSTS`, https only, default port, no credentials). `isValidExpoPushToken` uses the stricter rule.
- **PKG-2, 3, 5, 12, 21 (API client).** [`packages/api-client/src/mutator.ts`](../../packages/api-client/src/mutator.ts) was rewritten with a backward-compatible surface: a default 45 s timeout (120 s for uploads) composed with caller signals; the in-flight counter always decrements; `ApiError` gains `kind` (`http`, `network`, `timeout`, `invalid_response`), `messages` and `retryAfterMs`; a non-JSON 2xx throws instead of resolving `undefined`; network failures are wrapped with status 0; no token refresh on 401 from credential endpoints; arrays and dates in query parameters serialise correctly; `fetchAppVersionMeta` goes through the same path with a runtime shape check.
- **PKG-4.** `getApiBaseUrl` throws `ApiBaseUrlMissingError` in production when no URL is configured, instead of falling back to localhost. `apps/app/scripts/ensure-build-env.js` now also fails a release build without `EXPO_PUBLIC_API_URL`.
- **PKG-6, PKG-8.** Wall-clock matching works across local midnight; `fixed_utc` is parsed strictly as UTC and impossible dates are rejected. **Behaviour change:** a scheduled broadcast with no date no longer counts as ready.
- **PKG-9, 10, 11, 17, 18, 19, 20.** Input hardening: non-finite estate values produce an `estate_invalid` issue; the inheritance sum invariant returns an `invalid` outcome instead of throwing; Qaza helpers no longer produce `NaN` output; prayer import defaults to the local date; Arabic meridiem words parse; Hijri validator bounds corrected; theme colour helpers handle alpha and negative hue. No fiqh rule was changed.
- **PKG-13.** `"sideEffects": false` on shared and theme; api-client lists its one side-effect file.
- **PKG-14.** `noFallthroughCasesInSwitch` and `noImplicitOverride` added to the shared base (0 new errors in projects that extend it).
- **PKG-16.** The test network guard now covers `dns` and `dgram`, refuses `TEST_ALLOW_NETWORK=1` when `CI` is set, and a new test asserts that all ten Vitest configs load the guard.
- **Tests added.** api-client went from 0 to 64 tests; new suites in shared, theme and vitest-config. One existing test name changed (`import.test.ts`, UTC day → local day).
- **Verification reported.** Type-checks clean for every package and for admin, marketing and the API. shared 5,307 of 5,308 in the full run (one 30 s timeout under load, 3/3 on re-run); theme 165/165; api-client 64/64; vitest-config 36/36. `sideEffects` was checked by reading and grep, not by a bundle build.

### 2.4 API authentication and request handling

| Finding    | Change                                                                                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API-SEC-1  | TV pairing: new clients request a 256-bit poll secret (stored hashed) and poll with `POST /auth/tv/pairing/poll`. Collection is atomic. The legacy code-only `GET` remains for old TV builds.                                                                               |
| API-SEC-5  | Presenting a rotated-out refresh token revokes the session, with a 60 s grace that returns the same rotated token for a legitimate retry. Refresh tokens are now `<sessionId>.<secret>.<HMAC>`. New `POST /auth/logout-all`. No absolute session lifetime (owner decision). |
| API-SEC-6  | Production logs `[SECURITY]` warnings when `REDIS_URL` is unset ([`config/production-warnings.ts`](../../apps/api/src/config/production-warnings.ts)). Boot never fails.                                                                                                    |
| API-SEC-7  | Redirect allowlist enforced on `/auth/oauth/:provider` and `/auth/link`. The native Facebook redirect URI used by shipped builds is accepted on those two routes.                                                                                                           |
| API-SEC-8  | Optional OIDC nonce verified for Apple and Google id_tokens when supplied; iOS native Apple sign-in now sends one; `state` checked on the Apple `form_post` callback.                                                                                                       |
| API-SEC-9  | Cookie-authenticated unsafe requests must carry a trusted `Origin` (or `Sec-Fetch-Site`); the Apple callback is exempt ([`common/cookie-csrf.middleware.ts`](../../apps/api/src/common/cookie-csrf.middleware.ts)).                                                         |
| API-SEC-10 | Guest device id stored as `users.deviceIdHash`; lookup falls back to the legacy column and upgrades the row. The same id is hashed in `push_tokens` and `surface_push_registrations` (push/jobs workstream).                                                                |
| API-SEC-11 | Authentication runs before multipart bodies are buffered; Multer field, part and file limits set.                                                                                                                                                                           |
| API-SEC-12 | OAuth error responses are fixed text; provider detail goes to the log.                                                                                                                                                                                                      |
| API-SEC-13 | `GET /` and `GET /health` return `{ "status": "ok" }` only.                                                                                                                                                                                                                 |
| API-SEC-15 | `displayName` aligned with the column; `MaxLength` on OAuth strings; access-token TTL capped at 24 h; warnings for short cron secrets.                                                                                                                                      |
| API-SEC-16 | Owner decision: child details beyond the nickname are returned only to parents and to the child's own session.                                                                                                                                                              |
| MOB-SEC-3  | `POST /auth/oauth/:provider` issues HttpOnly cookies to web clients.                                                                                                                                                                                                        |

- **Compatibility.** Existing sessions upgrade to the new token format on their next refresh. Old app builds keep working: every new request field is optional.
- **Verification reported.** API type-check passed on the final run; 35 e2e tests passed; the agent's own unit suites passed. `pnpm --filter api test` never completed cleanly as a single command during this workstream, because other sessions were reinstalling dependencies mid-run. Later workstreams reported the full API suite passing (section 2.5, 2.6). App Jest for touched files: 20 suites, 551 tests. Nothing was tested on a device, on a TV build, or against real Postgres or Redis.

### 2.5 Cloud sync

**Server (DB-1, DB-3, DB-5, API-SEC-3).**

- **DB-1 (High).** Pull now filters and orders on a server-assigned `sync_records."serverUpdatedAt"`. On Postgres a trigger stamps it on every insert and on every update of `data`, `updatedAt` or `deletedAt`, so writers outside the sync service are covered. `updatedAt` is used only for last-write-wins. Existing rows are backfilled from `updatedAt` so existing cursors select what they did before. Each pull reaches two minutes behind `since` to cover commit-visibility and clock differences; re-sent rows are harmless because the client apply is last-write-wins. The reset marker is handled separately so it is not re-delivered.
- **DB-3.** Push is one transaction with a batched `INSERT … ON CONFLICT … WHERE stored."updatedAt" <= EXCLUDED."updatedAt"` in chunks of 100.
- **API-SEC-3.** Per-user rate limits (600/min, 3,000/h, separately for push and pull), account quotas (1,000,000 rows, 512 MiB), per-record caps, and optional keyset pagination (`limit`, `cursor`, `nextCursor`). Limits are derived in [`sync.limits.ts`](../../apps/api/src/sync/sync.limits.ts).
- **DB-5.** The Drizzle mirror of `sync_records` matches the table.

**Client.**

- Paged pull (500 per page) and chunked push (at most 400 records or 600,000 characters). Before this, a first sync over 500 records or 2 MB failed permanently.
- A one-time full pull (`pullVersion = 2`) recovers rows that updated devices had previously missed.
- **MOB-Q-3 (High).** The 15 former union-merge entities now merge item by item with tombstones ([`sync/blob-items.ts`](../../apps/app/src/sync/blob-items.ts)). The stored values are unchanged; per-item metadata travels beside `data.value`.
- **MOB-Q-7.** Store saves made between a sync merge and the store's reload are rebased three-way onto the merged value in [`db/store.ts`](../../apps/app/src/db/store.ts). No store was edited.
- **MOB-Q-20.** Storage-signal suppression is scoped to the keys the sync writes.
- 429 responses are retried with backoff; a 400 on the first paged request falls back once to the unpaged pull, so a client shipped ahead of the API still syncs.

**Qaza operation log (MOB-Q-8, decision D78).** Owner rule: a manual set or reset replaces the total as of its time; adds and completions after that moment still apply. Counters for Qaza and fasting debt now sync as an operation log (`qaza_ops`) with deterministic ids for day-linked debt, so two devices recording the same auto-added Qaza converge. Updated builds still publish the derived totals for old builds, and a total written by an old build is treated as a set. Operations older than 90 days fold into a baseline. The log uses a random per-install id, not the guest device id.

- **Tests added.** Missed-offline-edit and tombstone scenarios, concurrent pushes, pagination, limits, old-client shape, migration spec, HTTP e2e (API); cursor handling, one-time full pull, paging, chunking, two-device simulations for item merge and the operation log, store-write rebasing (app).
- **Tests changed because they encoded the defect.** `sync.service.spec.ts` "pull(since) only returns records updated after the given timestamp"; two wire-shape assertions in `blob-sync.test.ts`; `qaza-repository.test.ts` "setRoza … stamps a time unless one is supplied".
- **Verification reported.** `pnpm --filter api test`: 100 files / 1,647 tests plus 5 e2e files / 38 tests. App Jest across sync, db, stores and related suites: 111 of 112 suites, 1,368 of 1,370 tests; the failing suite (`zakat-calculator-repository.test.ts`) belongs to another session. App and API type-checks clean. **Not verified:** the trigger, the `timestamptz` column and true concurrent-transaction behaviour on real Postgres; any two-device run.
- **At the time of writing** a small follow-up was in progress: two fasting screens (`app/qaza/roza.tsx`, `components/ramadan/ramadan-make-up-offer.tsx`) still recorded "add days" as a set.

### 2.6 Push delivery and background jobs

| Finding                   | Change                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| JOB-3                     | Hard deadlines on every Expo request (10 s), Web Push send and APNs call (15 s); dispatchers stop claiming new jobs after 60 s so follow-up steps always run.                                                                        |
| JOB-4                     | `nextAttemptAt` with exponential backoff (30 s doubling, 15 min cap) and a terminal `failed` state after 8 attempts. Surface registration expiry is defaulted and clamped to 49 h; at most 10 active surface registrations per user. |
| JOB-5                     | After QStash scheduling only the changed columns are updated.                                                                                                                                                                        |
| JOB-6                     | Expo ticket ids are stored and receipts checked in the same cron tick; `DeviceNotRegistered` prunes the token. A missing ticket is a retryable failure.                                                                              |
| JOB-7                     | Swallowed dispatch errors are logged by job id and error class.                                                                                                                                                                      |
| JOB-8                     | A QStash callback for a deleted Live Activity job returns 200.                                                                                                                                                                       |
| JOB-9                     | The family digest treats only a unique violation as "already sent".                                                                                                                                                                  |
| API-SEC-2                 | `PUT /live-activities`: 30 per hour per user, at most 5 active activities.                                                                                                                                                           |
| API-SEC-4, DB-4           | Expo token validation, 10 tokens per user, registration rate limit, one row per token (unique index on `md5(token)`), index on `auth_sessions(userId)`.                                                                              |
| DB-2                      | Pool size and timeouts configurable by environment with serverless defaults.                                                                                                                                                         |
| DB-7                      | Circle member caps are checked inside the join transaction with row locks.                                                                                                                                                           |
| Circles (owner decisions) | Only the owner can remove a member of a partner circle; only the owner can remove a khatm admin. Both reject with HTTP 403.                                                                                                          |
| Time zones                | `push_tokens."timeZone"` stores the device's IANA zone on every registration; the app re-registers when the zone changes.                                                                                                            |

- **Verification reported.** API unit 104 files / 1,691 tests and e2e 5 files / 38 tests (with `--testTimeout=30000`); live-activity-delivery 85 and surface-push-delivery 125 tests; API build succeeds. Under load, two store specs hit 5 s timeouts and passed on re-run.

### 2.7 Admin console

- **Broadcast delivery (ADM-1, ADM-14, JOB-2, JOB-3).** A worker advances the cursor with a compare-and-set before any push leaves, so the wizard, a second tab, Resume and the cron cannot push the same user twice. A crash mid-batch can lose that batch's pushes but not repeat them. Creation is one transaction; Cancel takes a row lock and cannot be overwritten by an in-flight batch. Push sends have timeouts; a missing Expo ticket counts as a failure and tickets are recorded for the API's receipt check.
- **ADM-2.** Client-generated idempotency key stored in the existing `dedupe_key_prefix` column; Confirm is disabled while pending.
- **ADM-3.** The broadcast cron honours `CRON_DISABLED`.
- **ADM-4, JOB-1 and per-user local time (owner decision).** "Each user's local time" now delivers at the scheduled wall-clock time in each recipient's zone, taken from their most recently updated push token; users without a zone fall back to UTC. A per-user claim table (`admin_broadcast_deliveries`) keeps delivery at most once. A zone is due for 60 minutes; a spring-forward time is delivered at the transition and a repeated fall-back time once.
- **ADM-5.** Non-UUID search text no longer reaches a uuid column; malformed ids return 404; LIKE wildcards are escaped.
- **ADM-6.** Server actions return typed results so production shows the real validation message.
- **ADM-8, ADM-11.** Sessions are deleted when an admin is disabled or their role changes; 12 h idle timeout; the last-super_admin guard uses row locks in one transaction.
- **ADM-9, 10, 12, 13, 15, 16.** Cached anonymous health probe; report-only CSP; fixed error messages for `?error=`; the dev auth bypass also requires a loopback request host; bounded pages, paginated history, capped notes, paged Qur'an practice reads; server-side email validation, audit rows in the same transaction as the change, PKCE on admin sign-in.
- **ADM-17 (owner decision).** Above 1,000 recipients (`ADMIN_BROADCAST_CONFIRM_THRESHOLD`) the sender must type the audience size; the server re-counts and rejects a mismatch beyond max(10 users, 2%).
- **ADM-18 (owner decision).** The Users module is limited to support and super_admin. User identifiers that were visible to other roles in feedback, reports, OSS failures and media are hidden for those roles.
- **ADM-19.** `loading.tsx` and a dashboard error boundary; the broadcast wizard split into a hook and one component per step; dead code removed.
- **Type strictness.** `noUncheckedIndexedAccess` and `noFallthroughCasesInSwitch` enabled for admin; 16 errors fixed with guards.
- **Drizzle mirror.** `packages/db` mirrors every column and index added by today's five migrations.
- **Verification reported.** Admin type-check (stricter flags), 42 files / 323 tests, `packages/db` 42 tests, Biome, and `next build` all pass.

### 2.8 Mobile security

| Finding            | Change                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MOB-SEC-1          | The kids link shows a confirm card on every entry path and redeems only on tap.                                                                                 |
| MOB-SEC-2          | Report-only CSP in [`apps/app/vercel.json`](../../apps/app/vercel.json) with hash-allowlisted inline scripts; a test recomputes every hash from source.         |
| MOB-SEC-5          | Owner decision: `/mark-current` opened by URL shows a confirm screen. The app-icon quick action now uses the native command queue.                              |
| MOB-SEC-6          | pdf.js and its worker are loaded with SRI.                                                                                                                      |
| MOB-SEC-7, MOB-Q-6 | `static-json-fetch.ts`: 32 MiB size cap, structural validation before caching, per-attempt timeouts that fall through to the mirror. Tafsir pinned to a commit. |
| MOB-SEC-8          | Sentry scrubs invite codes and link tokens, including in transactions.                                                                                          |
| MOB-SEC-9          | A JS privacy cover hides the app in the app switcher while App Lock is on.                                                                                      |
| MOB-SEC-12         | `SYSTEM_ALERT_WINDOW` and legacy storage permissions blocked for TV.                                                                                            |
| MOB-SEC-14         | Inbox routes pass through `toInAppPath()`.                                                                                                                      |

- **Verification reported.** 55 suites / 904 tests, plus 14 i18n suites / 290 tests; type-check clean at the end. SRI and CSP inheritance were checked in headless Edge. New strings are in all 24 locales.

### 2.9 Tracker data correctness

- **MOB-Q-1 (High).** A mark command is accepted for the prayer day it belongs to (today or the day before), consistent with auto-qaza's rule that Isha runs until the next Fajr. A mark that arrives after auto-qaza already recorded "missed" completes the Salah and removes the Qaza it added. Undo now reverts the marked day.
- **MOB-Q-2 (High).** "Previous status" for a past-day edit comes from that day's own log. Covered by a 74-case transition table.
- **MOB-Q-5 (High).** Tasbeeh taps update memory immediately and are written in one batch 400 ms after the last tap (at most every 2 s), on backgrounding, and before any other tracker write or "Reset app data".
- **MOB-Q-21, MOB-Q-22.** Checklist toggles (Friday, Hajj, Umrah, White Days) build from current state with rollback on failure; a stale reverse-geocode result is ignored.
- **Verification reported.** All targeted suites pass, including an end-to-end test with the real stores and the real auto-qaza pass. App type-check clean.

### 2.10 React Compiler dependencies and render-time reads

- **MOB-Q-4 (High), MOB-Q-11, 12, 13, 31.** The mechanism was confirmed by compiling real files: the compiler (enabled under Metro only, never in Jest) drops memo dependencies that the callback does not reference. Fix: keyed readers (`useKeyedRead`, `useContentRead`, `useHijriRead`) make the invalidating value a real input. 85 flagged sites in 62 files, plus further sites of the same kind.
- **Frozen render reads.** 93 zero-argument reads of the clock or module state in render (for example "today" computed once at mount) were moved to `useToday()` / `useNow()` or the readers, across 81 files.
- **Guard.** [`src/__tests__/memo-deps-guard.test.ts`](../../apps/app/src/__tests__/memo-deps-guard.test.ts) fails on an unreferenced memo dependency, a module-scope dependency, a bare overlay-version read, and denylisted clock or module-state reads at render scope. Its allowlist is empty. It does not run the compiler.
- **MOB-Q-14.** Hot-path bailouts fixed in the prayer-status controller, tasbeeh counter, hadith collection screen, surah reader, `useEnsureContent`, `ScreenLayout` and others.
- **Verification reported.** Type-check clean; guard 4/4; 32 targeted suites / 446 tests; Biome clean. Compiler scans were run with scripts kept outside the repository.

### 2.11 Notifications and native surfaces (JS side)

MOB-Q-9 (taps and inbox rows deduplicated per delivery, not per reminder id), MOB-Q-10 (latest-wins queue for widget, Watch and Live Activity snapshot syncs), MOB-Q-11 (Hijri adjustment refreshes surfaces), MOB-Q-18 (snoozes not restored when reminders are off, permission is revoked, or the day is excused), MOB-Q-19 (no reschedule before preference and location stores hydrate), MOB-Q-23, MOB-Q-24, MOB-Q-25. Also: a reschedule already in flight can no longer re-arm reminders after a reset.

- **Verification reported.** Touched suites passed. The final i18n run for this workstream was blocked at the time by a broken `jest.setup.ts` (since fixed) and was covered by later runs.

### 2.12 Screen refactors and performance

MOB-Q-15 (hadith search debounced, paged, Fuse fallback only for 3+ characters), MOB-Q-16 and MOB-Q-26 (typed, exhaustive `lib/search-navigation.ts`; White Days result fixed; highlighting uses the debounced query), MOB-Q-17 (TV surah reader mounts 40 cards per page), MOB-Q-27 (statistics screen split), MOB-Q-28 (one shared Learn "Verses" screen), MOB-Q-29, MOB-Q-30, MOB-Q-32 (50 unreferenced exports deleted), MOB-Q-33.

- **Visible changes.** The Arabic line in search results uses the compact reading token (15 pt → 13 pt). The four Verses screens now share one behaviour (reading progress on; tafsir note not italic).
- **Verification reported.** Type-check clean; Biome clean on 110 files; targeted suites pass; the design-system guard passes after its baseline was lowered where counts fell.

### 2.13 Device handoff and backup encryption (owner decisions)

- **MOB-SEC-4.** A marker (`munib.localDataOwner`) records which account the local data belongs to. When a session with a different user id arrives, the existing full wipe runs before the session reaches React state or any push. A guest who signs up keeps their data (the API returns the same user id). If the app dies mid-wipe the old owner remains, so the next launch repeats the wipe. Decision D47 was amended.
- **MOB-SEC-10.** Optional passphrase on backup export: scrypt (the vault's parameters), HKDF-SHA256, AES-256-GCM, in a versioned envelope ([`lib/vault/backup-envelope.ts`](../../apps/app/src/lib/vault/backup-envelope.ts)). Plaintext export remains with a warning. Import accepts both formats; a wrong passphrase and a damaged file give different errors and write nothing.
- **Verification reported.** 153 suites / 1,799 tests in the wider run; type-check clean.

### 2.14 Native changes (written, not compiled)

All Swift and Kotlin in this section is **uncompiled and unrun**. Each edit carries an "UNTESTED ON DEVICE" comment. QA steps and risks are in [`NATIVE_CHANGES_UNTESTED.md`](NATIVE_CHANGES_UNTESTED.md).

- **MOB-SEC-9.** Android `FLAG_SECURE` on the main activity window while App Lock is on.
- **MOB-Q-1 follow-up.** Both native command queues stamp `enqueuedAt`; the JS handler judges a command as of that instant (bounded to 7 days). Unstamped commands behave as before.
- **MOB-SEC-15.** With App Lock on: Siri mark intents refuse and ask the user to open the app; iOS widget Mark buttons are hidden; the Live Activity and Android ongoing notification open the app.
- **MOB-SEC-5 follow-up.** The Android launcher shortcut and the focus-lock "I've prayed" action (both platforms) write the private command queue instead of opening the URL.
- **Verification reported (JS only).** Type-check clean; 19 suites / 301 tests and a wider 111 suites / 1,086 tests; a contract test reads the Swift and Kotlin sources and checks that each mark path is gated and that keys match.

### 2.15 Circle management (owner decision)

A "Manage circle" screen at `/circles/manage`: rename, change role, remove member, revoke invite, delete khatm, each behind a confirmation. Promoting a member to parent names the children whose data becomes visible and requires typing the member's name (matching is tolerant of case, accents, Arabic diacritics and Arabic/Urdu/Persian keyboard variants). `ConfirmDialog` gained a backward-compatible loose-match mode. On TV the screen is read-only, as circles already were.

- **Verification reported.** Type-check clean; 79 of 80 suites / 1,212 of 1,213 tests (the failure is another session's in-progress test). Not looked at on a device.

### 2.16 Documentation and configuration cleanups

Nine documentation drift items corrected (pnpm version, decisions range, health payload text, admin tables in [`DATA_INVENTORY.md`](../DATA_INVENTORY.md), stale pointers); a stale `codecov.yml` path removed; the lead fixed a broken `jest.setup.ts` mock, a missing Vitest import in the migration-guard spec, and made the `useIsOnline` cleanup tolerant of a missing subscription.

## 3. Owner decisions made during the audit

| Topic                                     | Decision                                                                         | Built                          |
| ----------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------ |
| Shared-device data handoff (MOB-SEC-4)    | Always start fresh for a different account                                       | Section 2.13                   |
| Backup export (MOB-SEC-10)                | Optional passphrase                                                              | Section 2.13                   |
| Large broadcasts (ADM-17)                 | Typed confirmation                                                               | Section 2.7                    |
| Users module (ADM-18)                     | Support and super_admin only                                                     | Section 2.7                    |
| Absolute session lifetime                 | No limit                                                                         | No change                      |
| Native fixes that cannot be compiled here | Write them, mark untested                                                        | Section 2.14                   |
| "Each user's local time" broadcasts       | Build real per-user delivery                                                     | Sections 2.6, 2.7              |
| Unused circle management API              | Build the UI now                                                                 | Section 2.15                   |
| Qaza counter merge (MOB-Q-8)              | Set wins, later operations apply                                                 | Section 2.5, D78               |
| Stricter indexing in `apps/app`           | Fix now                                                                          | In progress at time of writing |
| HSTS (MKT-5)                              | `includeSubDomains` and `preload`; owner confirmed all subdomains are HTTPS-only | Section 2.1                    |
| Analytics (MKT-6)                         | Keep Consent Mode, strip query strings                                           | Section 2.1                    |
| Child details (API-SEC-16)                | Parents only                                                                     | Section 2.4                    |
| `mark-current` link (MOB-SEC-5)           | Confirm when opened by URL                                                       | Sections 2.8, 2.14             |
| `expo-device-hub`                         | Remove                                                                           | Final install                  |
| Promote to parent                         | Owner confirms by typing the name                                                | Section 2.15                   |
| Partner circle removal                    | Owner only                                                                       | Sections 2.6, 2.15             |
| Khatm admin removal or demotion           | Owner only                                                                       | Sections 2.6, 2.15             |

## 4. Database migrations added

All are under [`apps/api/src/database/migrations/`](../../apps/api/src/database/migrations/) and are loaded by the migration glob. None has been run against PostgreSQL.

| Migration                                | What it does                                                                                                                                                                                                                                                    | Reversible                                                                                       | Locking and backfill                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `1720000016000-AuthHardening`            | Adds nullable `users.deviceIdHash` and `auth_sessions.previousRefreshToken`, `rotatedAt`, `rotatedTokenSealed`; backfills the hash with `sha256` (PostgreSQL 11+)                                                                                               | Columns can be dropped. After deploy, a rollback gives guests created in between a fresh account | Additive, nullable                                                                                                                                                                                                                                                                                                                         |
| `1720000017000-PushJobReliability`       | Adds `nextAttemptAt` and Expo ticket columns; partial indexes; `IDX_auth_sessions_userId`; deletes duplicate `push_tokens` rows per token (keeps the latest); unique index on `md5(token)`; hashes device ids in `push_tokens` and `surface_push_registrations` | **No.** Deleted duplicates and hashed ids cannot be restored                                     | Takes `SHARE ROW EXCLUSIVE` on `push_tokens` during dedupe (writes blocked, reads allowed). Index builds are not concurrent                                                                                                                                                                                                                |
| `1720000020000-SyncServerCursor`         | Adds `sync_records."serverUpdatedAt"` (`timestamptz(3)`), the stamping trigger, backfill, a validated `NOT NULL` check and the `("userId","serverUpdatedAt","id")` index                                                                                        | Column, trigger and index can be dropped                                                         | Commits the wrapping migration transaction and reopens one at the end, so earlier migrations in the same batch are committed at that point. Backfill in ranges of 5,000; about twice the table size until autovacuum. Index built concurrently. `lock_timeout = 5s`. Every step is idempotent. Assumes existing `updatedAt` values are UTC |
| `1720000021000-PushTokenTimeZone`        | Adds nullable `push_tokens."timeZone"` and a btree index                                                                                                                                                                                                        | Yes                                                                                              | Additive; no backfill                                                                                                                                                                                                                                                                                                                      |
| `1720000022000-AdminBroadcastDeliveries` | Creates `admin_broadcast_deliveries` (one row per broadcast and user), RLS forced                                                                                                                                                                               | Yes (drop table)                                                                                 | New table only. No migration spec was written                                                                                                                                                                                                                                                                                              |

## 5. Deployment runbook

1. **Rehearse the migrations on a copy of production first.** In particular `1720000020000` (mid-batch commit, disk growth) and `1720000017000` (irreversible, write lock on `push_tokens`).
2. **Deploy the API before any new app build.** The new client is tolerant of an old API (it falls back to an unpaged pull), but an old API does not know the new fields.
3. **Migrations on Vercel.** The API build now runs migrations only when `VERCEL_ENV=production`, or when `RUN_MIGRATIONS=1` is set. Confirm that the production deployment still migrates, and that `DATABASE_URL` is scoped per environment.
4. **New environment variables** (all optional, with defaults): `DATABASE_POOL_MAX`, `DATABASE_POOL_IDLE_TIMEOUT_MS`, `DATABASE_CONNECT_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS` (API); `ADMIN_BROADCAST_CONFIRM_THRESHOLD` (admin); `RUN_MIGRATIONS` (API build). If the database pooler rejects startup options, set `DATABASE_STATEMENT_TIMEOUT_MS=0` and use a role-level `statement_timeout` instead. `EXPO_PUBLIC_API_URL` is now required for release builds.
5. **Set `REDIS_URL` in production.** Without it, rate limits and TV pairing are per instance and the API logs a `[SECURITY]` warning at boot.
6. **HSTS preload.** The header alone does not preload the domain. Submit the apex domain at hstspreload.org. Removal from the preload list takes months.
7. **Takes effect only at the next build.** Native changes (section 2.14) at the next prebuild, after device QA; TV permission removals at the next TV prebuild; the web CSP and HSTS headers at the next web deploy.
8. **Old app builds.** They keep working. Specifically: sync becomes correct for future writes from the server change alone, but rows an old build already missed stay missed until it updates; removals in merged lists and Qaza operations propagate only between updated devices; old TV builds use the legacy pairing path; users on old builds receive "local time" broadcasts at the UTC time.
9. **Regenerate after merging.** Run `pnpm generate:api` once all changes are integrated, and a clean `pnpm install` so the lockfile's `overrides:` header matches `pnpm-workspace.yaml`.

## 6. Measured improvements

Only the following were measured. Everything else in the performance audit is counted from code or reasoned.

| Measure                                                                      | Before                                  | After                           | How measured                     |
| ---------------------------------------------------------------------------- | --------------------------------------- | ------------------------------- | -------------------------------- |
| Full-history scans for 33 tasbeeh taps                                       | 66                                      | 2                               | Counted in a Jest test           |
| Storage reads for 33 tasbeeh taps                                            | 462                                     | 14                              | Counted in a Jest test           |
| `app/statistics/index.tsx`                                                   | 1,572 lines                             | 193 lines                       | Line count                       |
| `app/search.tsx`                                                             | 1,472 lines                             | 1,007 lines                     | Line count                       |
| Learn "Verses" route files                                                   | 180–209 lines each                      | 41–62 lines each                | Line count                       |
| Functions that bail out of React Compiler                                    | 401 of 2,304                            | 369 (1,942 compile)             | Compiler scan script             |
| Memo dependencies used only as invalidation keys and dropped by the compiler | 120                                     | 0                               | Compiler scan script             |
| Render-time clock or module-state reads flagged by the guard                 | 100                                     | 0                               | Jest guard                       |
| api-client tests                                                             | 0                                       | 64                              | Test count                       |
| Sync push statements for 250 records                                         | Up to one read and one write per record | 3 inserts, at most 8 statements | Statement-count assertion        |
| `pnpm audit` advisories                                                      | 0                                       | 0                               | `pnpm audit`, 2,130 dependencies |

Not measured: bundle size, runtime frame times, API latency, database load, memory.

## 7. Known gaps in this report

- The outcomes above are the fix agents' own reports. The lead independently checked DB-1 against the code before assigning it, confirmed migration numbers are unique, and ran the spot checks noted in section 2.16.
- Work in progress at the time of writing: the `apps/app` strict-indexing pass (PKG-14), the two fasting "add days" paths (section 2.5), and a wording fix for the focus-lock notification.

## 8. Final verification

PENDING — to be filled in by the lead after the full monorepo verification run.
