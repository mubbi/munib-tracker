# Admin app — agent guide

Ops console at `apps/admin` (`@munib-tracker/admin`). Full product docs: [`docs/ADMIN.md`](../../docs/ADMIN.md), broadcasts: [`docs/ADMIN_BROADCASTS.md`](../../docs/ADMIN_BROADCASTS.md).

## Stack

- **Next.js 16.4** App Router (React 19.3, Tailwind 4.3, Vitest 5 — `vitest.config.mts`, `lib/**/*.{test,spec}.ts` only, behind the shared no-network guard; `test:db` is the one opt-in live-DB smoke), port **3002** (`app/`, `lib/`, `components/` — no `src/`)
- **Drizzle** through `@munib-tracker/db` — same Postgres as Nest; **no Nest admin CRUD**
- **Custom Google OAuth** + jose-signed cookie `mt_admin_session` (`ADMIN_SESSION_SECRET`)
- **Allowlist** `admin_users` with `enabled`; roles: `super_admin` | `support` | `ops` | `content` | `analytics`
- **Nav / RBAC:** `lib/permissions.ts`
- **Sign-in gate:** `components/ui/admin-sign-in-gate.tsx` — Google UI only after `?iAmAdmin=1` or `iAmAdmin()` in console
- **Local bypass:** `ADMIN_DEV_BYPASS_AUTH=1` (off in `.env.example`) + `NODE_ENV=development` + no `VERCEL` + loopback/unset `ADMIN_URL` + a loopback request `Host` → synthetic super_admin via `isLocalAuthBypassEnabled(requestHostHeaders(headers))` (never on preview/prod, LAN or tunnels)
- **Action errors:** expected failures are `AdminActionValidationError` / `AdminActionForbiddenError` with a fixed code (`lib/action-errors.ts`). Client-called server actions return `ActionResult` (`{ ok: false, error }`); inline form closures wrap their body in `runFormAction(path, …)` (`lib/form-action.ts`) and the page renders `<ActionErrorAlert error={searchParams.error} />`. Never put free text in `?error=`
- **Transactions:** the serverless pool has ONE connection — inside `db.transaction(async (tx) => …)` use only `tx` (a `getDb()` query there waits on itself). Write the audit row with `writeAuditLog(entry, tx)` in the same transaction as the change
- **Broadcast delivery:** batches are claimed before any push — cursor compare-and-set (`claimBroadcastBatch`) for immediate / fixed_utc, per-user rows in `admin_broadcast_deliveries` (`claimUserLocalDeliveries`) for `user_local`, whose zone maths lives in `lib/notifications/localTime.ts`; keep new delivery code behind that claim and inside the run budget (`lib/notifications/broadcastBudget.ts`). See [`docs/ADMIN_BROADCASTS.md`](../../docs/ADMIN_BROADCASTS.md#delivery-guarantees)
- **Security boundaries:** `lib/actions/*` helpers that take an `ActionContext` are `server-only`, never `"use server"` — call them from inline actions after `getActionContext()` (enforced by `lib/actions/server-action-boundary.test.ts`). Cookie-authenticated POST route handlers call `rejectCrossOrigin()` (`lib/auth/csrf.ts`). Response headers live in `lib/security-headers.ts`.

## Do

- Prefer existing patterns under `app/(dashboard)/` and `lib/`
- Mirror schema changes: TypeORM migration in `apps/api` **then** Drizzle in `packages/db`
- Use `APP_NAME` / `APP_TAGLINE` from `@munib-tracker/shared/constants/branding` and CSS variables in `app/globals.css`
- Keep sidebar modules Munib-only (see `NAV_ITEMS` in `lib/permissions.ts`)
- OSS CDN download failures: `/oss-failures` (module 13) — read-only ops list from `oss_content_download_failures`
- Marketing contact inbox: `/contact-messages` (module 14) — triage + admin notes on `contact_messages`
- Qur'an practice analytics: `/quran-practice` (module 15) — aggregate-only stats parsed from `sync_records` practice blobs (`lib/quran-practice-stats.ts`); no per-user rows
- Remote config `/remote-config` (module 20, super_admin / ops): kill switches + in-app banner in `app_remote_config` (D85) — contract and parsers in `@munib-tracker/shared/remote-config`, admin parsing in `lib/remote-config-admin.ts`, writes in `lib/actions/remote-config.ts` (row lock + upsert + before/after audit). Never add a switch only here: the API serves and the app gates it
- Feedback triage (`app_feedback.status`, D83: `lib/feedback-triage.ts`, `lib/actions/feedback.ts`), report replies (`content_reports.adminReply`, D84: `lib/report-reply.ts`, `replyToContentReport`), installed versions of active devices (`auth_sessions.appVersion` / `appPlatform` / `lastSeenAt`, D82: `lib/installed-versions.ts`); pushing one saved inbox row to a user goes through `lib/actions/push-inbox-row.ts`
- Circles `/circles` (16), Push delivery `/delivery` (17), Engagement & churn `/engagement` (18), App settings `/settings-mix` (19) — aggregate-only pages cached per instance (`lib/queries/{circles,delivery,engagement}.ts`, pure helpers in `lib/{circles-stats,delivery-health,engagement-stats}.ts`). Circles never read names / nicknames / intentions or per-circle rows
- Broadcast fan-out: `BROADCAST_USER_BATCH_SIZE` from `@munib-tracker/shared/admin-broadcasts`; product user ids are **UUIDs**
- Platform health: Nest `GET /api/v1/health` (via `API_URL`) — liveness only, the body is just `{ status }` (no Redis / service detail; API-SEC-13). `/platform` shows HTTP status + round trip, cron health, DB size / inbox growth / guest-cleanup backlog (`lib/queries/platform-ops.ts`), a content CDN probe, and — with the API's `REDIS_URL` — masjid quota and auth-throttle **counts** (`lib/redis/ops-stats.ts`; never list keys: they hold IPs and geohashes)
- Ops routes: `GET /api/cron` (bearer `ADMIN_CRON_SECRET`) lists the cron bucket index from `lib/admin-cron-buckets.ts`; `GET /api/health/db` is the admin DB probe
- Optional `REDIS_URL` / `REDIS_KEY_PREFIX` (same Redis as API) for broadcast cron leader locks
- Migrations status: TypeORM `migrations` table (not `__drizzle_migrations`)
- Guest metrics: count people with `COUNTED_USER_SQL` (live linked + verified guests) and linked accounts with `LINKED_USER_SQL` from `lib/guest-quality.ts` — never a bare `accountType = 'guest'` (includes crawler renders) or `accountType = 'user'` (includes closed, tombstoned accounts). Sign-up event counts use `SIGNUP_PERSON_SQL`. See [`docs/ADMIN.md`](../../docs/ADMIN.md#guest-accounts-verified-vs-unverified)
- Drizzle pitfalls: a correlated subquery used as a **select field** in a single-table `select().from(t)` must be wrapped in `selectField()` (`lib/query-conditions.ts`) — Drizzle strips table qualifiers from a field's top-level columns, so `"auth_sessions"."userId" = "users"."id"` silently becomes `"userId" = "id"`. Raw SQL returning a UTC `timestamp without time zone` column returns `col at time zone 'UTC'` so the driver parses the right instant in any server zone; raw Date params are sent as UTC (`pg.defaults.parseInputDatesAsUTC` in `lib/db.ts`) — don't use SQL `now()` against these columns
- Form actions: `runFormAction(path, task, { success: withNoticeParam(path, code) })` + `<ActionNoticeAlert params={searchParams} />` for success banners (`lib/action-notices.ts`, fixed codes); `<SubmitButton>` / `ConfirmSubmit` disable while pending; GET filter forms pass the other active params via `hidden`
- Navigation: new modules get an icon in `components/layout/nav-icons.ts`; queues that need a person go in `lib/queries/attention.ts` (sidebar badge + dashboard "Needs attention"); ⌘K palette commands live in `lib/command-palette.ts` (client-imported — no runtime DB imports there)

## Don’t

- Don’t add expense / RevenueCat / BYOS / ticket-catalog leftovers
- Don’t invent Nest admin endpoints for console CRUD — write via Drizzle
- Don’t assume integer product user ids
- Don’t introduce Auth.js / NextAuth — keep the custom OAuth + session helpers in `lib/auth/`
- Don’t add non-Munib cron buckets — only `process-broadcasts` in `lib/admin-cron-buckets.ts`

## Seed

```bash
node apps/admin/scripts/seed-admin.mjs you@example.com [role]
```

Loads `apps/admin/.env.local` or API `DATABASE_*`.

## Cron

External `ADMIN_CRON_SECRET` bearer against `/api/cron/process-broadcasts` (see playbooks + [`docs/ADMIN_BROADCASTS.md`](../../docs/ADMIN_BROADCASTS.md)). Redis leader lock when `REDIS_URL` is set (fail-open without it). Each run that holds the lock writes one `cron_runs` row (`ok` / `error`, duration, error message) via `recordCronRun()` in `lib/cron/recordCronRun.ts` — wrap any new cron bucket the same way; lock-skipped runs aren't logged. The API writes its own rows to the same table with `bucket_id` `api:*` (`API_CRON_JOBS` in `@munib-tracker/shared/admin-ops`, D86) — `/platform` reads them via `getLatestApiCronRuns()`; they are not admin cron buckets

## Branding

Emerald `#10b981`, gold `#e6c065`, cream `#F5F0E6` / dark `#152921`. Assets in `public/`.
