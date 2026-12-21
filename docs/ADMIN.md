# Admin Console

Ops console for Munib Tracker at **`admin.munibtracker.app`** (`apps/admin`, Next.js 16.4 App Router, port **3002**).

## Architecture

| Layer                       | Role                                                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **`apps/admin`**            | UI + Route Handlers. Talks to Postgres via **Drizzle** (`@munib-tracker/db`). Does **not** call Nest for admin CRUD.                   |
| **`packages/db`**           | Drizzle schemas mirroring Munib tables (`users`, content reports, feedback, sync, media, …) plus admin / broadcast / push tables.      |
| **`apps/api`**              | TypeORM owns DDL (migrations). Product APIs for the Expo app, including `/api/v1/notifications/*` for inbox + push-token registration. |
| **`@munib-tracker/shared`** | Broadcast contracts (`admin-broadcasts.ts`), branding, `OFFICIAL_ADMIN_ORIGIN`.                                                        |

Shared Postgres. Schema changes: TypeORM migration in `apps/api` first, then mirror columns in `packages/db` Drizzle schemas. On Supabase, use the Session pooler `DATABASE_URL`; RLS is forced by API migration `HardenSupabaseRls` (privileged DB role only — never the publishable anon key).

## Modules (sidebar)

Defined in `apps/admin/lib/permissions.ts` (`NAV_ITEMS`, sidebar order; `#` is the stable module id):

| #   | Module                | Path                | Purpose                                                                                                                                                                                                                                                                                           |
| --- | --------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Dashboard             | `/dashboard`        | KPIs, alerts, activity                                                                                                                                                                                                                                                                            |
| 2   | Users                 | `/users`            | Search (email / name / device id / exact UUID), detail: auth sessions (revoke), push tokens (test push / clear), recent inbox (mark read). No soft-delete / restore                                                                                                                               |
| 3   | Content reports       | `/reports`          | Triage Qur’an / Hadith / Names / Adhkar / Duas reports                                                                                                                                                                                                                                            |
| 4   | App feedback          | `/feedback`         | Settings → Send feedback (1–5 + note, D76) + canned replies                                                                                                                                                                                                                                       |
| 14  | Contact messages      | `/contact-messages` | Marketing-site contact form inbox + admin notes                                                                                                                                                                                                                                                   |
| 13  | OSS download failures | `/oss-failures`     | On-demand CDN failures (Qur’an editions, hadith, QCF fonts, audio)                                                                                                                                                                                                                                |
| 5   | App versions          | `/versions`         | Force-update / soft-update rows (`app_versions`)                                                                                                                                                                                                                                                  |
| 6   | Notifications         | `/notifications`    | Overview + cron run log (`cron_runs`); compose (`/notifications/new`) and history (`/notifications/broadcasts`) for in-app + push broadcasts                                                                                                                                                      |
| 7   | User media            | `/media`            | Custom-adhkar attachments                                                                                                                                                                                                                                                                         |
| 8   | Sync & devices        | `/sync`             | Aggregate counts only: auth sessions, push tokens, sync records by entity — no per-user "stuck users" list                                                                                                                                                                                        |
| 15  | Qur'an practice       | `/quran-practice`   | Aggregates from the synced practice blobs (`quran_practice_sessions`, `quran_companion_prefs`, `quran_memorization`): sessions, modes, listener use and quality, revision backlog, settings mix. Signed-in users only; counts only, no per-user rows. Roles: super_admin, ops, analytics, content |
| 9   | Auth & abuse          | `/auth-abuse`       | Product auth-session volume (7d, per day) + report / feedback volume signals. No failed-OAuth or rate-limit data (not recorded in the DB)                                                                                                                                                         |
| 10  | Platform              | `/platform`         | API liveness (`GET /api/v1/health` returns only `{ status }`: HTTP status + round trip), whether the admin cron-lock `REDIS_URL` is set (config only), TypeORM migration status                                                                                                                   |
| 11  | Administration        | `/administration`   | Provision / enable / re-role admin users, admin sessions, audit log, Google OAuth env check                                                                                                                                                                                                       |
| 12  | Playbooks             | `/playbooks`        | Ops runbooks + canned reply templates                                                                                                                                                                                                                                                             |

Munib-only — no expense, subscription, BYOS, or ticket-catalog surfaces.

## Auth & roles

1. **Custom Google OAuth** (not Auth.js) — email must exist in `admin_users` with `enabled = true`.
2. Session cookie: **`mt_admin_session`** (HttpOnly, signed with `ADMIN_SESSION_SECRET`).
3. Sign-in gate: Google button stays hidden until `?iAmAdmin=1` is in the URL (or `iAmAdmin()` in the browser console). See `AdminSignInGate`.
4. Roles: `super_admin` | `support` | `ops` | `content` | `analytics` — nav + actions gated in `apps/admin/lib/permissions.ts`; every page re-checks `assertModuleAccess`, every mutation its role.

| Module / capability                                                                      | super_admin |    support     |       ops       | content |    analytics    |
| ---------------------------------------------------------------------------------------- | :---------: | :------------: | :-------------: | :-----: | :-------------: |
| Dashboard, Qur'an practice (aggregates)                                                  |      ✓      | dashboard only |        ✓        |    ✓    |        ✓        |
| **Users** (search, detail, sessions, devices, push tokens, user actions)                 |      ✓      |       ✓        |        —        |    —    |        —        |
| User identity in other modules (email, user id / link, device id; email / device search) |      ✓      |       ✓        |     hidden      | hidden  |     hidden      |
| Content reports (triage)                                                                 |      ✓      |       ✓        |        —        |    ✓    |        —        |
| App feedback                                                                             |      ✓      |       ✓        |        —        |    —    | ✓ (no identity) |
| Contact messages                                                                         |      ✓      |       ✓        |        —        |    —    |        —        |
| OSS download failures                                                                    |      ✓      |       ✓        |        ✓        |    ✓    |        —        |
| App versions (edit: super_admin, ops)                                                    |      ✓      |      view      |        ✓        |    —    |        —        |
| Notifications (send broadcasts: super_admin, ops, content)                               |      ✓      |      view      |        ✓        |    ✓    |        —        |
| User media (takedown: super_admin, support)                                              |      ✓      |       ✓        | ✓ (no identity) |    —    |        —        |
| Sync & devices, Auth & abuse (aggregates)                                                |      ✓      |       ✓        |        ✓        |    —    |        —        |
| Platform                                                                                 |      ✓      |       —        |        ✓        |    —    |        —        |
| Administration                                                                           |      ✓      |       —        |        —        |    —    |        —        |
| Playbooks (canned-reply edits: super_admin, support)                                     |      ✓      |       ✓        |        ✓        |    ✓    |        —        |

The Users rule is enforced by the module guard plus `assertUserDataAccess` on the user pages and `assertSupportActions` in every user action; roles without it see "hidden" where a row would name a user, and their searches never match on user email or device id.

### Audit of personal-data views

Besides every mutation, the audit log (Administration → Audit log) records when an admin **looks at** personal data:

| Action                 | When                                                                                                                                                                         | Target                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `view_user`            | A user detail page is opened                                                                                                                                                 | `user:<id>`                                                                             |
| `view_content_report`  | A report detail page is opened by a role that sees the reporter (support, super_admin)                                                                                       | `content_report:<id>`                                                                   |
| `view_contact_message` | A contact message is opened                                                                                                                                                  | `contact_message:<id>`                                                                  |
| `view_oss_failure`     | An OSS-failure detail with a linked user is opened by support / super_admin                                                                                                  | `oss_failure:<id>`                                                                      |
| `search_personal_data` | A search that can match user identity runs: any Users search, and report / feedback / OSS-failure / contact-message searches by roles whose search covers email or device id | module, result count on the page, whether more pages exist, **keyed hash** of the query |

- **Search text is never stored.** It is itself personal data, so only an HMAC-SHA256 of the normalised query (trimmed, lower-cased, spaces collapsed) is kept, keyed from `ADMIN_SESSION_SECRET` with a purpose label. The same query gives the same hash (so repeated lookups can be correlated); rotating the secret changes future hashes.
- Roles that see identifiers as "hidden" produce no rows, and list pages without a search are not logged.
- Repeats are collapsed: the same admin, action and record (or query hash) within one minute is logged once. Searches run on submit, not per keystroke.
- Router prefetches never log (they're detected by Next's prefetch headers, and detail pages sit behind a loading boundary, so a prefetch doesn't render them). The write runs after the response (`after()`), and a failure is logged and ignored, so auditing never breaks or slows a page. Code: `apps/admin/lib/pii-audit.ts` / `pii-audit-core.ts`.

Bootstrap an allowlisted admin (after API migrations have created `admin_users`):

```bash
# From repo root; loads apps/admin/.env.local or apps/api DATABASE_*
node apps/admin/scripts/seed-admin.mjs you@example.com
# optional role (default super_admin): super_admin | support | analytics | ops | content
node apps/admin/scripts/seed-admin.mjs you@example.com ops
```

An unknown role is rejected. An email that is already allowlisted is left unchanged (change roles on the Administration page).

## Local development

```bash
pnpm install
# Ensure Postgres is up and API migrations have run (pnpm --filter api migration:run)
cp apps/admin/.env.example apps/admin/.env.local   # DATABASE_URL, ADMIN_SESSION_SECRET, Google OAuth
pnpm dev:admin   # http://localhost:3002
```

Set `ADMIN_DEV_BYPASS_AUTH=1` in `.env.local` (the `.env.example` default is `0`) and local `next dev` skips Google login with a synthetic **super_admin** session (`local-dev@localhost`). Open http://localhost:3002/dashboard directly.

This bypass is **hard-disabled** when `NODE_ENV !== "development"`, when `VERCEL` is set, when `ADMIN_URL` points at a non-loopback host, or when the **request** did not arrive on a loopback host (`Host` / `X-Forwarded-Host` must be `localhost`, `127.0.0.1` or `[::1]`) — Vercel preview and production always require real OAuth, and a `next dev -H 0.0.0.0`, LAN visitor or tunnel (ngrok, …) never gets the synthetic session.

Production also refuses a placeholder or low-entropy `ADMIN_SESSION_SECRET` (e.g. the `.env.example` value). Session JWTs are bound to the server-side `admin_sessions.token_hash`, so rotating the secret or deleting a session row signs that admin out immediately.

Sessions last at most 7 days and expire after **12 hours idle** (`last_used_at` is refreshed at most once a minute). Disabling an admin or changing their role deletes all of that admin's sessions in the same transaction (re-enabling never revives an old cookie), and the last enabled `super_admin` can't be demoted or disabled — the check runs under row locks, so two super_admins demoting each other at once can't both succeed. Google sign-in uses PKCE (S256); the state and verifier cookies are cleared on every callback outcome.

Form errors from server actions show as fixed messages: inline forms redirect with `?error=<code>` (codes and texts in `apps/admin/lib/action-errors.ts`; unknown codes show a generic message, URL text is never echoed), and client-called actions (broadcast wizard, cancel / resume) return `{ ok: false, error }`. Each dashboard page has a loading skeleton and a segment error boundary that keeps the sidebar.

Response headers (`apps/admin/lib/security-headers.ts`): the enforced CSP covers framing, `<base>`, plugins and form targets; a `Content-Security-Policy-Report-Only` header adds `default-src` / `script-src 'self'` so violations are visible before nonces are wired up. `GET /api/health/db?iAmAdmin=1` answers anonymous callers from a per-instance probe cached for 30 s; the detailed variant (admin session or cron bearer) probes fresh.

To exercise real Google sign-in locally: set `ADMIN_DEV_BYPASS_AUTH=0`, seed an allowlisted admin, then open `/login?iAmAdmin=1`.

```bash
node apps/admin/scripts/seed-admin.mjs you@example.com
```

Env reference: `apps/admin/.env.example` (`DATABASE_URL`, `ADMIN_URL`, `ADMIN_SESSION_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, `API_URL`, optional `ADMIN_DEV_BYPASS_AUTH`, VAPID + `ADMIN_CRON_SECRET`, optional `REDIS_URL` / `REDIS_TLS` / `REDIS_KEY_PREFIX` for the broadcast cron leader lock).

## Branding

Emerald (`#10b981`) + gold (`#e6c065`), cream light / deep green dark surfaces, Inter + Plus Jakarta Sans. Logos in `apps/admin/public/`. Product name / tagline from `@munib-tracker/shared/constants/branding` (`APP_NAME`, `APP_TAGLINE`).

## Related docs

- [`ADMIN_BROADCASTS.md`](./ADMIN_BROADCASTS.md) — fan-out, Expo Push, Web Push, product inbox
- [`PRODUCTION.md`](./PRODUCTION.md) — Vercel (fourth project), env vars, cron
- [`apps/admin/AGENTS.md`](../apps/admin/AGENTS.md) — agent conventions
- [`apps/admin/README.md`](../apps/admin/README.md) — quick start
- [`packages/db/README.md`](../packages/db/README.md) — Drizzle mirror package
