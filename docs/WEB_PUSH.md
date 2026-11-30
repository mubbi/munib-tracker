# Web Push + Surface Push (Salah phases)

Ops guide for scheduled Salah phase notifications on the Expo web PWA (install + offline: [`PWA.md`](PWA.md)) and
shared QStash/cron delivery used by Android Expo Push Live Update corrections.
Product UI / native surfaces: [`NATIVE_SURFACES.md`](./NATIVE_SURFACES.md).
ActivityKit (iOS) remains separate — [`LIVE_ACTIVITY_PUSH.md`](./LIVE_ACTIVITY_PUSH.md).

## Goal

Browser timers do **not** fire when the tab is closed. Web Push delivers
precomputed phase notifications (`upcoming` → `markSalah` → `afterSalah`) for
~48 hours after the user taps **Track this Salah**. Android uses the same job
table with an `expo` channel for killed-app corrections; local AlarmManager remains
authoritative on device.

## Architecture

```
Track this Salah (guest or linked)
  → Web: PushSubscription JSON  /  Android: Expo push token
  → PUT /api/v1/surface-push
  → Postgres: surface_push_registrations + surface_push_jobs
       ├─ preferred: Upstash QStash notBefore → POST …/surface-push/internal/deliver
       └─ always:   cron → POST …/surface-push/internal/dispatch-due
  → @munib-tracker/surface-push-delivery (web-push | Expo Push)
  → Service worker showNotification  /  Android OngoingSalahNotification
```

**Do not** mix ActivityKit APNs tokens into `surface_push_*` tables.

## Configure

| Var                        | Where                                            | Notes                                                      |
| -------------------------- | ------------------------------------------------ | ---------------------------------------------------------- |
| `VAPID_PUBLIC_KEY`         | API, admin, app (`EXPO_PUBLIC_VAPID_PUBLIC_KEY`) | Same key everywhere                                        |
| `VAPID_PRIVATE_KEY`        | API + admin                                      | Required to send                                           |
| `VAPID_SUBJECT`            | API + admin (optional)                           | `mailto:` or `https:`; defaults to `mailto:` support email |
| `API_PUBLIC_URL`           | API                                              | QStash callbacks                                           |
| `QSTASH_*`                 | API                                              | Shared with Live Activity                                  |
| `SURFACE_PUSH_CRON_SECRET` | API                                              | Cron drain                                                 |

Cron every 1–5 minutes:

```http
POST https://api.munibtracker.app/api/v1/surface-push/internal/dispatch-due
Authorization: Bearer $SURFACE_PUSH_CRON_SECRET
```

The same tick also drives the weekly family digest (D40, Friday 18:00 UTC; see
[`CIRCLES.md`](./CIRCLES.md)) — without this cron no digest is sent.

## Client

- Permission + subscribe: `registerWebPushSubscriptionWithApi` (user gesture)
- Schedule upsert on Track: `registerSurfacePushSchedule`
- Stop / logout: lifecycle + `unsubscribeWebPushSubscription`
- Service worker: `apps/app/public/expo-service-worker.js` (tag-replace, same-origin routes)
- iOS/iPadOS: installed Home Screen PWA required (16.4+)

## API

| Method   | Path                                         | Auth                 |
| -------- | -------------------------------------------- | -------------------- |
| `PUT`    | `/api/v1/surface-push`                       | JWT (guest + linked) |
| `PUT`    | `/api/v1/surface-push/:id/lifecycle`         | JWT                  |
| `DELETE` | `/api/v1/surface-push/:id`                   | JWT                  |
| `POST`   | `/api/v1/surface-push/internal/deliver`      | QStash signature     |
| `POST`   | `/api/v1/surface-push/internal/dispatch-due` | Cron bearer          |

Migrations: `1720000011000-SurfacePush`, `1720000017000-PushJobReliability` (backoff + Expo ticket columns). Regenerate client: `pnpm generate:api`.

## Limits

- Replaceable notifications — not a Live Activity / Dynamic Island.
- 48h client-precomputed horizon; reopen the app to refresh. The server caps it regardless of the client: `expiresAt` defaults to and is clamped at **now + 49 h** (`MAX_SURFACE_REGISTRATION_LIFETIME_MS`), updates scheduled past the effective expiry are dropped (no job, no QStash message) and `staleAt` is clamped to it.
- Per account: **30 registrations per hour** (429 beyond) and **10 active registrations** — registering past the cap ends the oldest (its jobs and QStash messages are cancelled).
- 404/410 Web Push and Expo `DeviceNotRegistered` responses invalidate the registration. `DeviceNotRegistered` usually arrives in the Expo **receipt**, not the ticket: delivered Expo jobs keep their ticket id (`surface_push_jobs.expoTicketId`) and each cron tick fetches receipts (≤ 300 tickets, ≥ 15 min old; tickets past Expo's ~24 h retention are dropped unchecked) and invalidates dead registrations + cancels their jobs. A response with no ticket counts as a retryable failure, never a success.
- Every Expo Push / Web Push request has a **10 s** deadline (`PUSH_REQUEST_TIMEOUT_MS`), far inside the 2 min processing lease, so a stalled provider can't cause a re-claim + duplicate send. Timeouts and transport errors are retryable.
- Retryable failures (provider 429/5xx, timeouts, no sender configured — e.g. VAPID unset) back off exponentially via `nextAttemptAt` (30 s doubling, max 15 min); after **8 attempts** the job is terminal `failed` and QStash gets a 200. The cron query skips jobs still backing off and orders by when each is due again, so failing jobs no longer pin the head of the queue.
- A cron tick stops claiming new jobs after **60 s** so receipts, expiry, purge, the family digest and circle retention still run. Swallowed errors are logged as `surface push job <id> failed: <ErrorClass>(<code>)` plus one summary line per tick — never tokens, endpoints or payloads.
- Registration dedupes updates by `dedupeKey` (last write wins). Delivery mirrors Live Activity: an in-flight / too-early job or a transient provider failure returns **503** (QStash retries with backoff), a deleted/terminal job is a no-op 200, and an older job is cancelled when a newer phase is already due or delivered. After QStash scheduling only `qstashMessageId` / `lastError` are updated, so a job delivered while `publishJSON` was in flight is never re-sent. The QStash signature is checked before the callback body is parsed (unsigned → 401).
- Web Push is sent with `urgency: high` and a TTL capped at the phase `staleAt`; a web job that is already stale is cancelled rather than shown late. Expo payloads (silent corrections) are not stale-capped.
- Cron also expires registrations past `expiresAt` (cancelling their jobs) and deletes ended/invalid/expired registrations after 7 days.
- The client persists the last registration id, so Stop / sign-out after a restart still ends server jobs. Android ignores data pushes whose `sessionId` is not the active, undismissed tracking session.
- Admin broadcasts prune `push_tokens` rows reported dead (Expo `DeviceNotRegistered`, Web Push 404/410); registering a token on a new account removes it from other accounts.
- `push_tokens` (`PUT /notifications/push-token`): one row per token (unique on `md5(token)`, migration `1720000017000-PushJobReliability`, which first deleted older duplicates keeping the latest registration). Expo tokens must match `ExponentPushToken[…]` / `ExpoPushToken[…]` (trimmed), web tokens must be a subscription on a known push service. Per account: **60 registrations per hour** and **10 tokens** — a new device past the cap replaces the least recently registered token. A token still re-registers to the current account. Each registration also carries the device's IANA zone (`timeZone`, from `Intl` on the client; migration `1720000021000-PushTokenTimeZone`) for per-user local-time admin broadcasts — unknown/invalid zones are stored as NULL rather than rejected, and the app re-registers on foreground when the zone changed. The guest device id in `push_tokens.deviceId` / `surface_push_registrations.deviceId` is stored as its SHA-256 (API-SEC-10).
- Circle / digest pushes record each Expo token's latest ticket (`push_tokens.expoTicketId`); the surface cron tick checks those receipts too and deletes tokens Expo reports `DeviceNotRegistered`.

## Database pool

Serverless instances each hold their own pool; the API defaults to `DATABASE_POOL_MAX=3` on Vercel with a 15 s `DATABASE_STATEMENT_TIMEOUT_MS` (plus `DATABASE_POOL_IDLE_TIMEOUT_MS`, `DATABASE_CONNECT_TIMEOUT_MS`). See `apps/api/.env.example`.

## Visible product pushes (circle events, D33)

`@munib-tracker/surface-push-delivery` also exports a typed **visible** path —
`createExpoVisiblePushSender()` (batched, 100 per request, `channelId: "default"`) and
`createWebVisiblePushSender(config)` (same VAPID keys; payload `{ title, body, data, tag }` read by
the service worker's `push` handler, tap → `data.url`). The silent `SurfaceSender` above stays
Salah-phase only. Circle khatm / dua events use it via `CirclePushService` against the
`push_tokens` registry — see [`CIRCLES.md`](./CIRCLES.md#realtime--push-d33).
