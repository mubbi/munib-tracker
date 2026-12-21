# Production

Canonical URLs live in [`packages/shared/src/constants/site.ts`](../packages/shared/src/constants/site.ts). Local dev uses your own hosts (API, Expo web, marketing).

| Role                             | Production URL                                                   | Env                                                                                                                            |
| -------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Marketing (`apps/marketing-web`) | `https://munibtracker.app`                                       | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_PRODUCT_APP_URL`, `DATABASE_URL` (contact form), optional `NEXT_PUBLIC_GA_MEASUREMENT_ID` |
| API (`apps/api`)                 | `https://api.munibtracker.app`                                   | `CORS_ORIGINS`, `DATABASE_*`, `JWT_SECRET`, OAuth secrets (see below)                                                          |
| Expo web (`apps/app`)            | `https://my.munibtracker.app`                                    | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_APP_URL` / `EXPO_PUBLIC_WEB_APP_ORIGIN`, `EXPO_PUBLIC_SITE_URL`, OAuth client IDs          |
| Admin (`apps/admin`)             | `https://admin.munibtracker.app`                                 | `DATABASE_URL`, `ADMIN_SESSION_SECRET`, Google admin OAuth, `ADMIN_CRON_SECRET`, VAPID (see [ADMIN.md](./ADMIN.md))            |
| App Store                        | `https://apps.apple.com/app/id6787222180`                        | ID `6787222180`, bundle `app.munibtracker` (`OFFICIAL_IOS_APP_STORE_*`)                                                        |
| Google Play                      | `https://play.google.com/store/apps/details?id=app.munibtracker` | Package `app.munibtracker` (`OFFICIAL_ANDROID_*`)                                                                              |

## Versions vs deploys

Published app versions (semver tags + per-app changelogs) are owned by
[Release Please](./RELEASES.md). Vercel and EAS/local store pipelines are **not**
gated on those tags today — deploys follow your existing Vercel/EAS setup. Treat
GitHub tags (`app-v…`, `api-v…`, `admin-v…`, `marketing-web-v…`) as the source of
truth for what version string you shipped.

## CORS

Production API: comma-separated `CORS_ORIGINS`, e.g.

`https://munibtracker.app,https://www.munibtracker.app,https://my.munibtracker.app`

Include `www` only if you serve it. Origins must match the browser’s exact scheme + host (no trailing path).

**Credentialed CORS is required for web Google/Apple auth** — the API sets HttpOnly cookies (`mt_access_token`, `mt_refresh_token`) and the Expo web client sends `credentials: "include"` with `x-munib-tracker-client: web`. Do not use a reflected/wildcard origin in production.

The admin console uses its **own** Google OAuth cookie (`mt_admin_session`) and talks to Postgres directly — it does **not** need to be listed in `CORS_ORIGINS` for product auth.

## OAuth (Google / Apple / Facebook)

Canonical setup: [`OAUTH_SETUP.md`](./OAUTH_SETUP.md). Deep links / App Links: [`DEEP_LINKS.md`](./DEEP_LINKS.md).

### API project (Vercel `apps/api`)

| Variable                                                                     | Notes                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GOOGLE_OAUTH_CLIENT_IDS`                                                    | Comma-separated Web + iOS + Android client IDs                                 |
| `GOOGLE_OAUTH_WEB_CLIENT_ID`                                                 | Optional; defaults to first audience                                           |
| `GOOGLE_OAUTH_WEB_CLIENT_SECRET`                                             | Web client secret only                                                         |
| `OAUTH_REDIRECT_URI_ALLOWLIST`                                               | Web origins, App Link return URLs, Google reversed schemes, Apple API callback |
| `APPLE_CLIENT_IDS`                                                           | Bundle ID + Services ID                                                        |
| `APPLE_SERVICES_ID` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` | Web/Android Apple code exchange                                                |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET`                                    | Optional Facebook Login                                                        |
| `CORS_ORIGINS`                                                               | Must include `https://my.munibtracker.app`                                     |

### Expo web project (Vercel `apps/app`)

| Variable                           | Notes                                                                 |
| ---------------------------------- | --------------------------------------------------------------------- |
| `EXPO_PUBLIC_GOOGLE_CLIENT_ID_WEB` | Web OAuth client                                                      |
| `EXPO_PUBLIC_APPLE_SERVICES_ID`    | Services ID (matches API)                                             |
| `EXPO_PUBLIC_WEB_APP_ORIGIN`       | Prefer this for OAuth redirects (falls back to `EXPO_PUBLIC_APP_URL`) |
| `EXPO_PUBLIC_FACEBOOK_APP_ID`      | Optional                                                              |

Native iOS/Android builds also need the per-platform Google client IDs and (for Apple on Android) App Links verification.

## Vercel (four projects)

Link the **same repo** to **four projects** with root directories `apps/marketing-web`, `apps/api`, `apps/app`, and `apps/admin`. Each `vercel.json` installs from the monorepo root via `cd ../.. && pnpm install --frozen-lockfile`.

Git auto-deploy is off (`git.deploymentEnabled: false`) — deploy with the Vercel CLI or dashboard Promote.

| Project   | Root                 | Build                                                                                                | Output                                                                           |
| --------- | -------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Marketing | `apps/marketing-web` | `turbo run build --filter=marketing-web`                                                             | Next.js `.next` (Vercel default)                                                 |
| API       | `apps/api`           | `node apps/api/scripts/run-migrations.mjs` (guarded `migration:run`) then `turbo build --filter=api` | Serverless handler `api/index.js` → `dist/vercel-handler.js` (rewrites → `/api`) |
| Web app   | `apps/app`           | `turbo run build:web --filter=app`                                                                   | `apps/app/dist`                                                                  |
| Admin     | `apps/admin`         | `turbo run build --filter=@munib-tracker/admin`                                                      | Next.js `.next` (`X-Robots-Tag: noindex`)                                        |

### Super-admin console

- Domain: `admin.munibtracker.app`
- Ops guide: [`ADMIN.md`](./ADMIN.md) · broadcasts: [`ADMIN_BROADCASTS.md`](./ADMIN_BROADCASTS.md)
- After API migrations create `admin_*` tables, seed the first operator:
  `node apps/admin/scripts/seed-admin.mjs you@example.com`
- Google OAuth **web** client (separate from product OAuth) — redirect URI:
  `https://admin.munibtracker.app/api/auth/callback/google`
- Required env (see `apps/admin/.env.example`): `DATABASE_URL`, `ADMIN_URL`, `ADMIN_SESSION_SECRET` (≥32 chars), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `API_URL`
- Cron (cron-job.org every 15 min): `GET|POST https://admin.munibtracker.app/api/cron/process-broadcasts` with `Authorization: Bearer $ADMIN_CRON_SECRET`
- Web Push: set the same VAPID pair on admin **and** API (`VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY`); set `EXPO_PUBLIC_VAPID_PUBLIC_KEY` on the app. Scheduled Salah phases use `SURFACE_PUSH_CRON_SECRET` + QStash — see [`WEB_PUSH.md`](./WEB_PUSH.md).
- ActivityKit Live Activity pushes (API): see **[`LIVE_ACTIVITY_PUSH.md`](./LIVE_ACTIVITY_PUSH.md)** — set `APNS_*`, keep cron on `POST …/live-activities/internal/dispatch-due` with `LIVE_ACTIVITY_CRON_SECRET`, optionally add Upstash QStash (`QSTASH_*`, `API_PUBLIC_URL`). Future Fly.io worker notes live in that guide (not required yet).
- Android Live Update corrections use the existing Expo Push token and require no additional API credentials (same surface-push cron).

Web export uses Expo Router **`asyncRoutes` (web only)** and ships ~468 JS chunks (2026-07-12 measure). Home critical-path size / Lighthouse lab scores: [`PROFILING.md`](./PROFILING.md). After deploy, optional CrUX/field Web Vitals remain open.

Set env vars per project from `apps/*/.env.example`.

### Create / link projects

From the repo (with [Vercel CLI](https://vercel.com/docs/cli) logged in):

```bash
# Marketing — root directory apps/marketing-web
cd apps/marketing-web && vercel link

# API — root directory apps/api
cd apps/api && vercel link

# Expo web PWA — root directory apps/app
cd apps/app && vercel link

# Admin console — root directory apps/admin
cd apps/admin && vercel link
```

In each Vercel project settings, confirm **Root Directory** matches the table above. Custom domains: add in Vercel; point DNS (often CNAME to `cname.vercel-dns.com` for subdomains).

### API on Vercel

- NestJS boots once per cold start via `api/index.js` → rspack `dist/vercel-handler.js` (built by `nest build` with `builder: rspack`)
  (Express adapter; Vercel `(req, res)` forwarded directly to Express — not `serverless-http`);
  `vercel.json` rewrites all paths to `/api`.
- `vercel.json` sets `"framework": null` so Vercel does **not** use NestJS zero-config (that builder leaves `@munib-tracker/shared` as `.ts` requires Node cannot load). `rspack.config.js` allowlists `@munib-tracker/*` so those sources are inlined into `dist/vercel-handler.js`. `"outputDirectory": "."` — API is functions-only (no static `public/` site).
- Runtime is **Node 24.x** (`engines` in `apps/api/package.json`, which overrides the Node.js Version in the Vercel project settings for both the build and the function). It matches local development and CI (`.nvmrc`, `engines` in the root `package.json`), so what CI tests is what production runs. Vercel offers 22.x / 24.x / 26.x; bump the major here and in `.nvmrc` together. The old reason for staying on 22 — the optional native dep `dtrace-provider` failing to compile — no longer applies: it is under `allowBuilds: false` in `pnpm-workspace.yaml`, so its install script never runs. The first deploy after the bump should still go to a preview before production (manual deploys).
- Package manager: **pnpm 12.23** (`packageManager` in the root `package.json`; Vercel resolves it through Corepack).
- Build runs `apps/api/scripts/run-migrations.mjs` (a guarded `migration:run`) before `nest build`. **Preview guard (DEPLOY-1):** on Vercel, migrations run only when `VERCEL_ENV=production`, so a preview build can never migrate a production database that shares `DATABASE_URL`. Outside Vercel (local, CI) they always run. Set `RUN_MIGRATIONS=1` to force them in a preview that has its own database, or `RUN_MIGRATIONS=0` to skip them in any environment. Decision logic is unit-tested in `apps/api/src/database/run-migrations-guard.spec.ts`.
- Set production Postgres as **`DATABASE_URL`** on the API project (same Supabase Session pooler URI as admin — name it `DATABASE_URL`, not `POSTGRES_URL`). Build-time migrations need this available to **Production** builds. Optional `DATABASE_MIGRATE_URL` if runtime uses the transaction pooler (`:6543`); otherwise migrate auto-upgrades `:6543` → `:5432`. Discrete `DATABASE_HOST` / `USER` / … remain a local fallback only.
- **Supabase Postgres:** prefer the **Session** pooler (port `5432`) for Nest/TypeORM and admin. TLS is auto-enabled for Supabase hosts; admin/marketing use `@munib-tracker/db` which strips invalid `supa*` query params and pins the bundled Supabase CA when needed. Migration `HardenSupabaseRls` enables forced RLS on all app tables and revokes Data API grants from `anon` / `authenticated` / `service_role` — Nest and admin keep working because they connect as the privileged DB role (`BYPASSRLS`). Do **not** put the Supabase publishable (`anon`) key in any Munib app; optionally turn off unused Data API exposure in the Supabase dashboard.
- OAuth: set `GOOGLE_OAUTH_*`, `APPLE_*`, and `OAUTH_REDIRECT_URI_ALLOWLIST` as in [OAUTH_SETUP.md](./OAUTH_SETUP.md) before enabling social sign-in.
- Content-report + custom-adhkar image attachments: set `CLOUDINARY_CLOUD_NAME`,
  `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` so uploads survive serverless
  cold starts. Optional `CLOUDINARY_FOLDER` (default `munib-tracker/reports`) and
  `CLOUDINARY_USER_MEDIA_FOLDER` (default `munib-tracker/custom-adhkar`; authenticated
  delivery). Uploads use `asset_folder` `{prefix}/{userOrReportId}` so each owner’s
  media stays in one folder. Local disk (`REPORT_ATTACHMENTS_DIR` / `USER_MEDIA_DIR`)
  is for development only (defaults `./uploads/reports` and `./uploads/user-media` under `apps/api/`).
  Filenames are kept as UTF-8 (Arabic/Urdu safe) and downloads send an RFC 5987
  `filename*` header.
- Rate limits (content reports, app feedback, auth) and short-lived caches (app
  version meta): set `REDIS_URL` (and optional `REDIS_KEY_PREFIX`) for durable
  limits across instances; otherwise in-memory fallback. Monitor via
  `REDIS_URL` presence and the `[SECURITY]` boot warning (`GET /api/v1/health` returns only `{ "status": "ok" }`, by design, or `503 { "status": "degraded" }` when the database is unreachable).
  **Redis Cloud** (`*.db.redis.io`): paste the console URI as-is. If TLS is
  **off** in the console, use `redis://…`; if TLS is **on**, use `rediss://…`.
  Optional `REDIS_TLS=true|false` overrides the scheme. Ensure the database CIDR
  allow list permits Vercel (or leave the public endpoint open with a strong password).
- **Client IP & rate limits:** per-IP limits (auth, child-link redeem, masjids proxy)
  key on `clientIp(req)` (`apps/api/src/common/client-ip.ts`), never the first
  `X-Forwarded-For` value (client-controlled, so trivially spoofed). The API assumes
  it sits behind **exactly one trusted proxy hop** — Vercel's edge, which overwrites
  `X-Forwarded-For` with the real client address. `create-app.ts` therefore sets
  Express `trust proxy` to `1` whenever `VERCEL` is set and `clientIp` uses `req.ip`.
  Hosting elsewhere (Fly, a load balancer, Cloudflare in front of Vercel …) must set
  `TRUST_PROXY_HOPS` to the real number of trusted hops (`0` = clients connect
  directly). Without `trust proxy` the helper ignores `X-Forwarded-For` entirely —
  with no trusted proxy every value in it may be client-written — and keys on the
  TCP peer (`req.socket.remoteAddress`, IPv4-mapped `::ffff:` stripped). Behind an
  untrusted proxy that peer is the proxy, so every client would share one bucket:
  production logs a `[SECURITY]` boot warning when `TRUST_PROXY_HOPS` is unset off
  Vercel. Client IPs are rate-limit keys only — never logged.
- Optional `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (+ `VAPID_SUBJECT`) for Web Push (admin + API scheduler).
- **Masjid finder:** `GEOAPIFY_API_KEY` (Production only, **Sensitive**; never `EXPO_PUBLIC_*`) — key restrictions, quota guard and rotation in [`GEOAPIFY.md`](./GEOAPIFY.md). Unset = public Overpass only.
- **ActivityKit Live Activity push:** `APNS_*`, `LIVE_ACTIVITY_CRON_SECRET` (+ cron), optional `QSTASH_*` / `API_PUBLIC_URL` / `ACTIVITYKIT_TOKEN_ENCRYPTION_KEY` — [`LIVE_ACTIVITY_PUSH.md`](./LIVE_ACTIVITY_PUSH.md).
- **Surface push (Web + Android Expo Push):** `SURFACE_PUSH_CRON_SECRET` — [`WEB_PUSH.md`](./WEB_PUSH.md).

### Redis (optional, multi-instance)

When **`REDIS_URL`** is set (`apps/api/.env.example`, same value on admin when used):

- Shared **rate limits** across API replicas
- Short-lived **JSON caches** (app version meta on the API)
- **Cron leader election** on admin broadcast processing (`process-broadcasts`)

**Redis Cloud:** copy the connection string from the Redis console (username is
usually `default`; public port is often `1xxxx`). Match TLS to the console
toggle — do not force `rediss://` when TLS is disabled.

When unset, apps degrade gracefully: in-memory rate limits per process, no Redis
caches, cron may run on every overlapping trigger.

Optional **`REDIS_KEY_PREFIX`** namespaces keys as `mt:{prefix}:…` (defaults to `NODE_ENV`).

Marketing contact form submissions are stored in Postgres (`contact_messages`); rate limit is
**2 messages per email per 24 hours** (enforced in `apps/marketing-web` against the DB). Set
`DATABASE_URL` on the marketing-web Vercel project (same DB as API/admin).

### Admin on Vercel

- Project root `apps/admin` — see `vercel.json` (`noindex` headers, `ADMIN_URL` defaulted to production).
- Set production `DATABASE_URL` (same Postgres as API), session + Google admin OAuth, `API_URL=https://api.munibtracker.app`, `ADMIN_CRON_SECRET`, and VAPID keys.
- Optional admin ops stats: the API's `REDIS_URL` / `REDIS_KEY_PREFIX` (masjid quota + auth-throttle counts on `/platform`) and `GEOAPIFY_DAILY_CREDITS` (set to the API's value; unset = 3000, the API default).
- Admin does not need to be in API `CORS_ORIGINS` (direct DB access + its own cookie).

### Expo web on Vercel

```bash
pnpm --filter app run build:web   # → apps/app/dist
```

Production client env (baked at build time):

| Variable                           | Example                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`              | `https://api.munibtracker.app/api/v1`                                      |
| `EXPO_PUBLIC_APP_URL`              | `https://my.munibtracker.app`                                              |
| `EXPO_PUBLIC_WEB_APP_ORIGIN`       | `https://my.munibtracker.app` (OAuth / App Links; falls back to `APP_URL`) |
| `EXPO_PUBLIC_SITE_URL`             | `https://munibtracker.app`                                                 |
| `EXPO_PUBLIC_GOOGLE_CLIENT_ID_WEB` | Web OAuth client ID                                                        |
| `EXPO_PUBLIC_APPLE_SERVICES_ID`    | Apple Services ID                                                          |

### Marketing on Vercel

| Variable                           | Example                                                                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`             | `https://munibtracker.app`                                                                                                                                                             |
| `NEXT_PUBLIC_PRODUCT_APP_URL`      | `https://my.munibtracker.app`                                                                                                                                                          |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`    | `G-XXXXXXXX` (optional GA4; empty disables). First-party cookie banner + Consent Mode v2 gates analytics storage                                                                       |
| `NEXT_PUBLIC_APPLE_PROVIDER_TOKEN` | Optional. App Store Connect provider token (`pt`): App Analytics → Sources → Campaigns → generate any link and copy its `pt=` value. Adds `pt`/`ct` campaign tokens to App Store links |

#### After every production deploy: IndexNow

```bash
cd apps/marketing-web && vercel deploy --prod
pnpm indexnow:marketing            # from the repo root
```

`scripts/indexnow.ts` reads the live sitemap and submits the pages whose `<lastmod>` changed
since the last ping (first run: the last 7 days) to IndexNow — Bing, Yandex, Seznam, Naver and
others share it, and ChatGPT search uses Bing's index, so new pages are picked up within hours.
`--dry-run` prints the URLs, `--all` submits every page, `--since YYYY-MM-DD` picks a date. It
refuses to run until the key file `https://munibtracker.app/413e0ed5370853ba9114f22952893236.txt`
(from `apps/marketing-web/public/`) is live. Google doesn't use IndexNow: submit
`https://munibtracker.app/sitemap.xml` once in Search Console (it re-reads it on its own after that),
and the same sitemap in Bing Webmaster Tools.

#### One-time setup: store attribution

- **Google Play:** nothing to set up. Play links carry an install `referrer` with
  `utm_campaign` (where the link sits, e.g. `feature_hero`) and `utm_content` (the feature page).
  See Play Console → Grow users → Store listing acquisition → filter by UTM.
- **App Store:** set `NEXT_PUBLIC_APPLE_PROVIDER_TOKEN` (above), redeploy, then see App Store
  Connect → App Analytics → Sources → Campaigns. Campaign name = `<placement>-<feature>`.
- **Web app:** links carry the same UTM tags, but `my.munibtracker.app` has no analytics by design,
  so web-app visits are measured on the marketing side only (`download_click` with
  `platform: web`, `placement`, `feature`).

#### One-time setup: Google Analytics 4 (≈ 3 minutes, do it on launch day)

Events are collected automatically, but their **parameters only appear in reports after you
register them**, and registration is not retroactive.

1. GA4 → **Admin → Data display → Custom definitions → Create custom dimension**, scope **Event**,
   once for each parameter: `feature`, `placement`, `platform`, `menu`, `percent`, `page_language`
   (dimension name = parameter name). `content_group` is built in — nothing to register.
2. **Admin → Data display → Events**: once `download_click` has fired at least once (click any
   store badge on the live site with analytics allowed), toggle **Mark as key event**. Optionally
   also `contact_form_submit`.
3. Check it works: **Admin → DebugView**, or Reports → Realtime, while clicking around the site.

Event reference: [`apps/marketing-web/AGENTS.md`](../apps/marketing-web/AGENTS.md#analytics--consent).

## HSTS and preload

The three browser-facing web hosts (marketing `apps/marketing-web/next.config.ts`, admin `apps/admin/lib/security-headers.ts`, Expo web `apps/app/vercel.json`) send `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`. The API is not an HTML host and is unchanged.

The header alone does **not** get the domain preloaded. The owner must submit the apex domain at <https://hstspreload.org> (it checks the header on the apex and every subdomain). Removal from the preload list is slow (months, tied to browser release cycles), so every current and future subdomain must stay HTTPS-only before submitting.

## Release runbook (2026-11-30 hardening)

Applies to the first deploy of the hardening release (sync server cursor, auth hardening, push
reliability, per-user local-time broadcasts, circle ownership transfer). Old app builds keep working
against the new API; the new app expects the new API.

### Deploy order

1. **Rehearse the migrations on a copy of production first** (tests run on in-memory SQLite, so the
   sync trigger, `timestamptz` column, concurrent index build and row-lock paths have never run on
   PostgreSQL). Time `1720000020000` and check disk headroom.
2. **Deploy the API before any new app build.** A new client tolerates an old API (it falls back to an
   unpaged pull), but an old API ignores the new fields.
3. Migrations run in the API build, production only (see the preview guard under
   [API on Vercel](#api-on-vercel)); confirm `DATABASE_URL` is scoped per Vercel environment.
4. Run `pnpm generate:api` and a clean `pnpm install` after integrating, so the OpenAPI client and the
   lockfile `overrides:` header match the workspace.

### Migrations

All in [`apps/api/src/database/migrations/`](../apps/api/src/database/migrations/).

| Migration                                | What it does                                                                                                                                                                                                                                      | Reversible                                                                                            | Locking and backfill                                                                                                                                                                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1720000016000-AuthHardening`            | Nullable `users.deviceIdHash`; `auth_sessions.previousRefreshToken`, `rotatedAt`, `rotatedTokenSealed`; backfills the hash with `sha256` (PostgreSQL 11+)                                                                                         | Columns can be dropped; guests created after deploy get a fresh account on rollback                   | Additive, nullable                                                                                                                                                                                                                                                                                              |
| `1720000017000-PushJobReliability`       | `nextAttemptAt` and Expo ticket columns; partial indexes; `IDX_auth_sessions_userId`; de-duplicates `push_tokens` per token (keeps the latest); unique index on `md5(token)`; hashes device ids in `push_tokens` and `surface_push_registrations` | **No.** Deleted duplicates and hashed ids cannot be restored. Back up both push tables before running | `SHARE ROW EXCLUSIVE` on `push_tokens` during the de-dupe (writes blocked, reads allowed). Index builds are not concurrent                                                                                                                                                                                      |
| `1720000020000-SyncServerCursor`         | `sync_records."serverUpdatedAt"` (`timestamptz(3)`), the stamping trigger, backfill from `updatedAt` (assumed UTC), a validated `NOT NULL` check and the `("userId","serverUpdatedAt","id")` index                                                | Column, trigger and index can be dropped                                                              | **Commits the wrapping transaction mid-batch** and reopens one at the end, so earlier migrations in the same batch commit at that point. Backfill in ranges of 5,000; needs about twice the `sync_records` table size until autovacuum. Index built concurrently; `lock_timeout = 5s`; every step is idempotent |
| `1720000021000-PushTokenTimeZone`        | Nullable `push_tokens."timeZone"` (device IANA zone) and a btree index                                                                                                                                                                            | Yes                                                                                                   | Additive; no backfill                                                                                                                                                                                                                                                                                           |
| `1720000022000-AdminBroadcastDeliveries` | `admin_broadcast_deliveries` (one row per broadcast and user; the per-user local-time claim), forced RLS                                                                                                                                          | Yes (drop table)                                                                                      | New table only                                                                                                                                                                                                                                                                                                  |
| `1720000023000-CircleOwnershipTransfers` | `circle_ownership_transfers`: an owner's offer to one adult member and its answer (one `pending` per circle via a partial unique index; forced RLS; see [`CIRCLES.md`](./CIRCLES.md))                                                             | Yes (drop table)                                                                                      | New table only                                                                                                                                                                                                                                                                                                  |

`packages/db` mirrors every column and index above. Design background: server cursor and paging in
[`DATA_INVENTORY.md`](./DATA_INVENTORY.md#3-cloud-sync), Qaza op log in D78
([`DECISIONS.md`](./DECISIONS.md)), per-batch broadcast claims and local-time delivery in
[`ADMIN_BROADCASTS.md`](./ADMIN_BROADCASTS.md).

### Environment variables

All optional unless stated.

| Variable                            | Project           | Notes                                                                                                                                                                                |
| ----------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_POOL_MAX`                 | API               | 1–50 connections per instance; default 3 on Vercel, 10 elsewhere                                                                                                                     |
| `DATABASE_POOL_IDLE_TIMEOUT_MS`     | API               | Default 10000                                                                                                                                                                        |
| `DATABASE_CONNECT_TIMEOUT_MS`       | API               | Default 15000 (fail fast on an unreachable database)                                                                                                                                 |
| `DATABASE_STATEMENT_TIMEOUT_MS`     | API               | Default 15000; sent as a startup option. **A connection pooler may reject startup options.** If connections fail, set it to `0` and use `ALTER ROLE … SET statement_timeout` instead |
| `RUN_MIGRATIONS`                    | API build         | `1` forces migrations in a preview with its own database; `0` skips them anywhere (see [API on Vercel](#api-on-vercel))                                                              |
| `AUTH_TV_LEGACY_PAIRING`            | API               | Default off. `true` re-enables code-only TV pairing for old TV builds (production logs a `[SECURITY]` warning while it is on)                                                        |
| `TRUST_PROXY_HOPS`                  | API               | Only for non-Vercel hosting; see [API on Vercel](#api-on-vercel)                                                                                                                     |
| `ADMIN_BROADCAST_CONFIRM_THRESHOLD` | Admin             | Default 1000 recipients; above it the sender must type the audience size                                                                                                             |
| `EXPO_PUBLIC_API_URL`               | Expo web / native | **Now required** for release builds (`apps/app/scripts/ensure-build-env.js` fails without it; the API client no longer falls back to localhost in production)                        |

### Breaking changes

- **Old Apple TV / Android TV builds can no longer sign in by QR** once the API deploys. They show
  "Couldn't start TV sign-in…" because new pairings need a poll secret. Ship TV builds from the new
  app, or set `AUTH_TV_LEGACY_PAIRING=true` on the API as a stop-gap (it re-opens a phishable
  code-only path; turn it off once TV builds have updated).
- `GET /health` returns `503 { "status": "degraded" }` when the database is down (it used to answer
  `ok` regardless). Point uptime monitors and load balancers accordingly.
- A scheduled broadcast with no date no longer counts as ready.
- Old app builds: sync is correct for future writes from the server change alone, but rows an old
  build already missed stay missed until it updates; removals inside merged lists and Qaza operations
  propagate only between updated devices; users on old builds with no push time zone receive "user
  local time" broadcasts at the UTC time.

### Takes effect only at the next build or deploy

- Native changes (App Lock gating, `enqueuedAt`, launcher shortcut activity, `FLAG_SECURE`): next
  native prebuild, **after** the device QA in
  [`NATIVE_SURFACES.md`](./NATIVE_SURFACES.md#untested-native-changes--device-qa-before-release).
- TV permission removals (`SYSTEM_ALERT_WINDOW`, legacy storage): next TV prebuild
  (`pnpm prebuild:app:tv`).
- Web CSP (report-only) and HSTS headers: next web deploy of each host.

### Owner infrastructure actions

- **HSTS preload:** submit the apex domain at <https://hstspreload.org> (see
  [HSTS and preload](#hsts-and-preload)). Removal takes months.
- **Vercel environment scoping:** confirm `DATABASE_URL` is scoped per environment on all four
  projects (the build-time guard only protects the API build).
- **`REDIS_URL` in production:** without it rate limits and TV pairing are per instance and the API logs
  a `[SECURITY]` warning at boot. Set it and confirm the warning is gone.
- **Statement timeout vs the pooler:** see `DATABASE_STATEMENT_TIMEOUT_MS` above.
- **Least-privilege role for marketing:** the site uses the shared `DATABASE_URL` but needs only
  `INSERT` and `SELECT` on `contact_messages`; create a dedicated role and connection string.
- **Secret scan of git history:** run `gitleaks detect --log-opts="--all"` once (the audit only checked
  tracked files and deleted file names).
- **Dependabot security updates:** `.github/dependabot.yml` exists; enable the repository setting too.

## Verify after deploy

```bash
curl -sS https://api.munibtracker.app/api/v1/health
curl -sI https://my.munibtracker.app/
curl -sI https://munibtracker.app/
curl -sI https://admin.munibtracker.app/
```

Deep-link well-known files: generated at web/export build (`apps/app/scripts/generate-well-known.mjs`); verify hosts + env fingerprints per [DEEP_LINKS.md](./DEEP_LINKS.md).
