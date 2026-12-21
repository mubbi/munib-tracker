# Admin broadcasts & in-app notifications

How Munib Tracker sends **ops announcements** from the admin console to signed-in product users (Expo + web).

## End-to-end flow

```
Admin UI (/notifications, /notifications/new)
  → writes admin_broadcasts (+ optional schedule: immediate | fixed_utc | user_local)
  → cron-job.org → /api/cron/process-broadcasts
      Authorization: Bearer $ADMIN_CRON_SECRET
    or manual "process" → POST /api/broadcasts/:id/process (admin session)
  → batches users (BROADCAST_USER_BATCH_SIZE = 200)
  → inserts in_app_notifications rows
  → Expo Push API (native) + Web Push (VAPID)
Product app
  → PUT /api/v1/notifications/push-token
  → GET /api/v1/notifications/in-app
  → kind: admin_announcement
```

## Targeting, history and cron health (console)

- **Targeting:** platform and language filters match on `push_tokens` — a user is included when one of their tokens matches every device filter, and the push goes only to their matching devices (`pushTokenMatchSql`); in-app goes to every included user. Only live linked accounts are targeted (never guests or closed accounts, `LINKED_USER_SQL`). Review shows how many recipients push can reach.
- **History:** filter by status, schedule, category or title. Columns show the failure or missed-window reason, users not reached, failed pushes and open / click rates. Row actions (send-capable roles only): **Process now** (immediate, or fixed-UTC once due — drives batches from the browser), **Resume** (failed only), **Cancel** (with confirmation), **Duplicate** (`/notifications/new?from=<id>` copies content, targeting, channels and tap action — never the schedule or request key). An immediate send still running after 30 minutes is flagged **Stalled**.
- **Cron health:** the Notifications overview, the history page, the wizard (for scheduled sends) and `/platform` warn when `CRON_DISABLED` is set, `ADMIN_CRON_SECRET` is missing, no `process-broadcasts` run is recorded in the last 35 minutes (or ever), or the last run failed (`lib/notifications/broadcastCronHealth.ts`).
- **In-app screens (D87):** an internal link may open any screen in `ADMIN_BROADCAST_INTERNAL_SCREENS` — home, inbox, settings, My reports, Qur'an, hadith, duas, zikr, adhkar builder, search, plus (from Dec 2026) tracker, library, qaza, fasting, calendar, events, masjid finder, circles, group khatm, Names of Allah, duroods, habits, learn Qur'an, achievements and history. The app checks the same list itself, so builds older than D87 ignore links to the newer screens and only open the inbox message; the wizard and review step say so when one is picked (`requiresNewAppForInternalScreen`, `ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS`). "Message this user" and report replies use the same list.
- **Local-time window stays 60 minutes (D88):** a `user_local` user whose send time passed more than an hour ago is skipped rather than messaged late; watch cron health instead of widening the window.
- **Inbox retention (D81):** the API's inbox sweep deletes read inbox rows after 90 days and every row after 180. Broadcast totals (`in_app_sent`, `opened_count`, `clicked_count`, …) live on `admin_broadcasts`, so history stats survive the purge.
- **Wizard:** closing the tab mid-send asks for confirmation; a replayed create (same request id after a dropped response) says the edits were not applied instead of reporting a fresh send.

## Delivery guarantees

- **Create is idempotent per wizard session.** The wizard sends a client-generated `requestId` (UUID); the broadcast's `dedupe_key_prefix` is `admin-broadcast-<requestId>`. A repeated submit (double click, retry after a dropped response) returns the broadcast already created instead of inserting a second one (transaction + `pg_advisory_xact_lock` on the prefix). The row is inserted with its final route data and prefix (id reserved with `nextval`), together with its audit row, in one transaction. Confirm is disabled while the create is pending and after the send.
- **`user_local` claims per user.** Zones come due at different times and a user's zone can change mid-broadcast, so a single ascending cursor no longer fits. Each batch inserts its users into `admin_broadcast_deliveries` (`broadcast_id`, `user_id` primary key; API migration `1720000022000`) with `ON CONFLICT DO NOTHING RETURNING` and delivers only the users it inserted — at most one delivery per user, for push-only broadcasts too (they leave no inbox row to dedupe on). Claims are refused once the broadcast is no longer active; a failure before any push deletes the batch's claims so Resume re-delivers them.
- **Large broadcasts need a typed confirmation (ADM-17).** Above `ADMIN_BROADCAST_CONFIRM_THRESHOLD` recipients (default 1,000, `LARGE_BROADCAST_THRESHOLD_DEFAULT`), the review step asks the sender to type the audience size before Confirm enables. The create action re-counts the audience and rejects the send unless the typed number is within max(10 users, 2 %) of the server's count at that moment (the audience can change between preview and send); the wizard then re-previews and asks again. Such sends carry `large_audience: true`, `confirmedAudience` and `confirmThreshold` (plus `totalUsers`) in their `create_admin_broadcast` audit row. No second approver.
- **Each batch is claimed atomically.** Before delivering, a worker advances `cursor_user_id` with a compare-and-set (`UPDATE … WHERE id = $1 AND cursor_user_id = <value it read> AND status IN ('pending','scheduled','processing') RETURNING *`). Only one caller — wizard loop, a second tab, Resume, or the cron — can win a given batch; the others skip it. Batches are therefore delivered **at most once**: the cursor moves before any push leaves the server, so a timeout or crash mid-batch can lose that batch's pushes but never re-send them. A failure _before_ any push (token load / inbox insert) rewinds the cursor so Resume re-delivers the whole batch. With in-app enabled, only users whose inbox row the batch inserted get the push.
- **Cancel wins.** Cancel locks the row; completion / failure updates only apply to active statuses, so an in-flight batch can never turn a cancelled broadcast into `completed`. A cancelled broadcast can't be claimed again.
- **Time budgets.** Every Expo request has an `AbortSignal` timeout and every Web Push send a `timeout` (10 s); a batch's push phase has a 25 s deadline (sends not started by then count as failed). Routes only start a batch while a worst-case batch (~35 s) still fits `maxDuration` (manual process route 60 s, cron 300 s). Timed-out sends are counted in `push_failed` and are not retried (the provider may already have accepted them).
- **Web Push endpoints** must be on the push-service host allowlist (`isValidWebPushSubscription` in `@munib-tracker/shared`, the same list `@munib-tracker/surface-push-delivery` uses: FCM, Mozilla, Apple, WNS; default port, no credentials); other stored endpoints are skipped and counted as failed.
- **Expo tickets.** A chunk response missing a ticket counts as failed, never sent. Tokens with a `DeviceNotRegistered` ticket are deleted, and each accepted send's ticket is stored on `push_tokens.expoTicketId` / `expoTicketAt`, so the API's receipt check (surface-push cron → `CirclePushService.checkReceipts`) also prunes tokens Expo reports gone only in the receipt.
- **Device ids** in `users.deviceIdHash` and `push_tokens.deviceId` are SHA-256 hex (API migrations `AuthHardening` / `PushJobReliability`); admin device search hashes the input (or takes a pasted hash) and matches those columns only — the legacy plaintext `users.deviceId` is never read or shown.
- Every manual `POST /api/broadcasts/:id/process` call writes a `process_admin_broadcast` audit row (batches, status, duration).

## Schedule modes

| Mode         | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `immediate`  | Sent now; the wizard drives batches, the cron finishes anything left.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `fixed_utc`  | The entered date/time **is UTC**; the cron sends once it's due.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `user_local` | **Each user's local time.** A user is due when the scheduled wall-clock time arrives in their own zone: the IANA zone of their most recently updated push token (`push_tokens."timeZone"`, API migration `1720000021000`). Users with no zone (older app builds), no token, or a zone the runtime doesn't know get it at the time in **UTC**. Zones come due from UTC+14 to UTC−12, so the broadcast stays `processing` for ~26 h; every cron run delivers only users whose zone is due (from its time until 60 min after, `USER_LOCAL_DELIVERY_WINDOW_MINUTES`) and who have no delivery claim yet, and it completes when nobody is left or every remaining zone's window has closed (users missed that way are skipped with a note, never sent hours late). DST: a time that doesn't exist (spring forward) is delivered at the transition; a time that occurs twice (fall back) is delivered once, at the first occurrence (`zoneDueInstant` in `lib/notifications/localTime.ts`). |

Completion is cursor-based (the audience is exhausted), so push-only broadcasts complete too.

## Tables (Postgres)

Owned by TypeORM migration `1720000005000-AdminAndNotifications` in `apps/api`; mirrored in `@munib-tracker/db`:

| Table                  | Purpose                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `admin_broadcasts`     | pending / scheduled / processing / completed / failed / cancelled; cursor (`cursor_user_id`) is **user UUID text** |
| `in_app_notifications` | Per-user inbox (`kind`, title, body, route data, read/click timestamps, …)                                         |
| `push_tokens`          | Expo / web push endpoints per user                                                                                 |
| `admin_users`          | Allowlisted operators (`enabled` flag)                                                                             |
| `admin_sessions`       | Admin cookie sessions                                                                                              |
| `admin_audit_log`      | Admin action audit                                                                                                 |
| `canned_replies`       | Support reply templates (Playbooks / feedback)                                                                     |
| `cron_runs`            | Cron execution history (shown on the Notifications overview)                                                       |

## Nest product API (`apps/api`)

Prefix: `/api/v1/notifications`. VAPID public key is unauthenticated; all other routes need a product JWT (linked accounts for push).

| Method  | Path                    | Role                                        |
| ------- | ----------------------- | ------------------------------------------- |
| `GET`   | `/vapid-public-key`     | Public; returns `VAPID_PUBLIC_KEY` when set |
| `PUT`   | `/push-token`           | Register / refresh Expo or web push token   |
| `GET`   | `/in-app`               | Paginated inbox                             |
| `GET`   | `/in-app/unread-count`  | Unread count                                |
| `POST`  | `/in-app/mark-all-read` | Mark all read                               |
| `PATCH` | `/in-app/:id/read`      | Mark one read                               |
| `POST`  | `/in-app/:id/engage`    | Open/click engagement (broadcast counters)  |

The admin console does **not** compose broadcasts through these routes — it writes `admin_broadcasts` via Drizzle and runs fan-out in admin Route Handlers / cron.

## Shared contracts

`packages/shared/src/admin-broadcasts.ts` (import `@munib-tracker/shared/admin-broadcasts`):

- `BROADCAST_USER_BATCH_SIZE` — `200`
- Audiences, categories, platforms, schedule modes, status enums, title/body limits
- External URL allowlist helpers for deep links
- `ADMIN_BROADCAST_INTERNAL_SCREENS` (in-app link allowlist) and `ADMIN_BROADCAST_LEGACY_INTERNAL_SCREENS` / `requiresNewAppForInternalScreen` for screens older builds don't open

Official admin origin: `OFFICIAL_ADMIN_ORIGIN` in `packages/shared/src/constants/site.ts` (`https://admin.munibtracker.app`).

## Expo app

- Notification kind: **`admin_announcement`**
- Client helpers: `apps/app/src/lib/notifications-api.ts`
- Inbox sync + push-token registration on signed-in sessions
- Copy under the notifications namespace in `apps/app/src/i18n/*.json`

## Cron

External scheduler (e.g. cron-job.org every 15 minutes) — not configured in `apps/admin/vercel.json`:

| Path                           | Auth                                       | Purpose                                                              |
| ------------------------------ | ------------------------------------------ | -------------------------------------------------------------------- |
| `/api/cron/process-broadcasts` | `Authorization: Bearer $ADMIN_CRON_SECRET` | Drain due `admin_broadcasts`, fan-out inbox + push (`GET` or `POST`) |

Catalog entry: `apps/admin/lib/admin-cron-buckets.ts` (`process-broadcasts` only; `GET /api/cron` lists buckets). When `REDIS_URL` is set, a Redis leader lock (`lib/redis/redisCronLock.ts`) stops overlapping cron hits; without Redis every hit runs (fail-open) — duplicate delivery is prevented by the per-batch claim either way. Each run that holds the lock writes one `cron_runs` row (`ok` / `error`, duration, error) via `lib/cron/recordCronRun.ts`, shown on the Notifications overview; lock-skipped hits aren't logged.

Each run picks up to 20 due broadcasts (`CRON_PICK_LIMIT`; `user_local` rows stay active ~26 h but idle runs are cheap), oldest schedule first (`scheduled_at NULLS FIRST, id`; `user_local` rows from when UTC+14 reaches their time), and works through them within the 300 s budget. A failing broadcast is marked `failed` and the others still run; the run is then recorded as `error`.

**Kill switch:** with `CRON_DISABLED=1` (or `true`) the cron endpoint returns `{ skipped: true, disabled: true }` without touching the DB or writing a `cron_runs` row — matching the dashboard banner. Manual sends from the wizard (operator-driven) still work.

## Env

**Admin** (`apps/admin/.env.example`): `DATABASE_URL`, `ADMIN_SESSION_SECRET`, Google OAuth, `API_URL`, `ADMIN_CRON_SECRET`, matching VAPID public + private keys to send Web Push, optional `VAPID_SUBJECT` (`mailto:` / `https://`; defaults to `mailto:` the official support email), optional `REDIS_URL` / `REDIS_TLS` / `REDIS_KEY_PREFIX` for the cron lock.

**API**: optional `VAPID_PUBLIC_KEY` so web clients can call `GET /api/v1/notifications/vapid-public-key`.

## Related

- [`ADMIN.md`](./ADMIN.md) — console overview
- [`PRODUCTION.md`](./PRODUCTION.md) — production env + deploy
