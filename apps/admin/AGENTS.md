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
- Broadcast fan-out: `BROADCAST_USER_BATCH_SIZE` from `@munib-tracker/shared/admin-broadcasts`; product user ids are **UUIDs**
- Platform health: Nest `GET /api/v1/health` (via `API_URL`) — liveness only, the body is just `{ status }` (no Redis / service detail; API-SEC-13). `/platform` shows HTTP status + round trip and whether the admin's own cron-lock `REDIS_URL` is set
- Ops routes: `GET /api/cron` (bearer `ADMIN_CRON_SECRET`) lists the cron bucket index from `lib/admin-cron-buckets.ts`; `GET /api/health/db` is the admin DB probe
- Optional `REDIS_URL` / `REDIS_KEY_PREFIX` (same Redis as API) for broadcast cron leader locks
- Migrations status: TypeORM `migrations` table (not `__drizzle_migrations`)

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

External `ADMIN_CRON_SECRET` bearer against `/api/cron/process-broadcasts` (see playbooks + [`docs/ADMIN_BROADCASTS.md`](../../docs/ADMIN_BROADCASTS.md)). Redis leader lock when `REDIS_URL` is set (fail-open without it). Each run that holds the lock writes one `cron_runs` row (`ok` / `error`, duration, error message) via `recordCronRun()` in `lib/cron/recordCronRun.ts` — wrap any new cron bucket the same way; lock-skipped runs aren't logged.

## Branding

Emerald `#10b981`, gold `#e6c065`, cream `#F5F0E6` / dark `#152921`. Assets in `public/`.
