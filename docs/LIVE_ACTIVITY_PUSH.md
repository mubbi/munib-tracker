# Live Activity remote push (ActivityKit)

Ops + architecture for closed-app Salah phase updates (Mark → after-Salah adhkar → upcoming). Product UI / native surfaces: [`NATIVE_SURFACES.md`](./NATIVE_SURFACES.md). Production env checklist: [`PRODUCTION.md`](./PRODUCTION.md).

## Goal

Local JS `setTimeout` / `Activity.update` do **not** run reliably when the iOS app is suspended or killed. ActivityKit **APNs** pushes (`apns-push-type: liveactivity`) apply precomputed content-state at each phase boundary.

## Architecture (current)

```
iOS ActivityKit (pushType: .token)
  → onPushToken + widget snapshot schedule
  → PUT /api/v1/live-activities  (JWT; Nest on Vercel)
  → Postgres: live_activity_push_tokens + live_activity_push_jobs
       ├─ preferred: Upstash QStash notBefore → POST …/internal/deliver
       └─ always:   cron → POST …/internal/dispatch-due
  → @munib-tracker/live-activity-delivery (APNs HTTP/2 + atomic claim)
  → device Live Activity UI updates
```

| Piece                                   | Role                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| App `src/lib/live-activity/`            | Start/update/end; build schedule; register token; lifecycle ended/dismissed            |
| Nest `apps/api/src/live-activities/`    | Auth, upsert, QStash schedule/verify, TypeORM store adapter                            |
| `@munib-tracker/live-activity-delivery` | Framework-agnostic APNs client, token crypto, claim/deliver/dispatch                   |
| Postgres                                | Source of truth for tokens + pending jobs (migration `1720000010000-LiveActivityPush`) |
| QStash                                  | Optional exact-time wake-ups (`notBefore`)                                             |
| Cron                                    | Required safety net + sole path when QStash is unset/exhausted                         |

**Do not** route ActivityKit tokens through Expo Push / admin broadcast fan-out — different protocol.

## What to configure now

### 1. APNs (required for any remote update)

On the **API** Vercel project (`apps/api/.env.example`):

| Var                | Notes                                                                             |
| ------------------ | --------------------------------------------------------------------------------- |
| `APNS_TEAM_ID`     | Apple Developer Team ID                                                           |
| `APNS_KEY_ID`      | Key ID of an **APNs** Auth Key (`.p8`) — prefer dedicated, not Sign in with Apple |
| `APNS_PRIVATE_KEY` | PEM on one line with literal `\n`                                                 |
| `APNS_BUNDLE_ID`   | Default `app.munibtracker` → topic `{bundle}.push-type.liveactivity`              |

### 2. Encryption (recommended)

| Var                                | Notes                                                             |
| ---------------------------------- | ----------------------------------------------------------------- |
| `ACTIVITYKIT_TOKEN_ENCRYPTION_KEY` | Optional 32-byte key, base64. If unset, derived from `JWT_SECRET` |

### 3. Scheduler — pick one or both

**Recommended:** QStash **and** cron. Cron alone is fine early; QStash alone is **not** — free-tier/outage leaves jobs stuck without a drain.

#### QStash (optional, preferred timing)

| Var                          | Notes                                                                      |
| ---------------------------- | -------------------------------------------------------------------------- |
| `API_PUBLIC_URL`             | Public API origin, no trailing slash (e.g. `https://api.munibtracker.app`) |
| `QSTASH_TOKEN`               | Upstash token                                                              |
| `QSTASH_CURRENT_SIGNING_KEY` | For `POST …/internal/deliver` JWT verify                                   |
| `QSTASH_NEXT_SIGNING_KEY`    | Next signing key (rotation)                                                |

Callback URL (published by the API):  
`{API_PUBLIC_URL}/api/v1/live-activities/internal/deliver`

#### Cron fallback (keep even with QStash)

| Var                         | Notes                      |
| --------------------------- | -------------------------- |
| `LIVE_ACTIVITY_CRON_SECRET` | Bearer secret for dispatch |

Schedule (e.g. [cron-job.org](https://cron-job.org)) every **1–5 minutes**:

```http
POST https://api.munibtracker.app/api/v1/live-activities/internal/dispatch-due
Authorization: Bearer $LIVE_ACTIVITY_CRON_SECRET
```

Each run processes up to **50** due `pending` jobs (`DELIVERY_BATCH_SIZE`), recovers expired `processing` leases, and cleans expired tokens. It does **not** fan out to all users — only jobs with `executeAt <= now` whose backoff (`nextAttemptAt`) has passed. A run stops claiming new jobs after **60 s** (`DISPATCH_TIME_BUDGET_MS`) so token expiry/cleanup always runs; unclaimed jobs stay due for the next tick. Swallowed per-job errors are logged as `live activity job <id> failed: <ErrorClass>(<code>)` plus one summary line per tick — never tokens or content-state.

### 4. Client / native

- Ship an iOS build with `pushType: .token` (`modules/munib-live-activity`)
- User must enable Live Activity in Settings → Notifications
- Registration is best-effort (needs session + token event + snapshot)

### 5. Migrate DB

API Vercel build already runs `pnpm --filter api migration:run`. Tables: `live_activity_push_tokens`, `live_activity_push_jobs` (Drizzle mirror in `packages/db`). Migration `1720000017000-PushJobReliability` adds the nullable `live_activity_push_jobs.nextAttemptAt` backoff column.

### 6. Database pool (serverless)

QStash wake-ups at adhan time spin up many function instances at once, each with its own pool. The API defaults to a small pool on Vercel and a statement timeout; tune with `DATABASE_POOL_MAX` (default 3 on Vercel), `DATABASE_POOL_IDLE_TIMEOUT_MS` (10 s), `DATABASE_CONNECT_TIMEOUT_MS` (15 s) and `DATABASE_STATEMENT_TIMEOUT_MS` (15 s, `0` = off) — see `apps/api/.env.example`.

## API surface

| Method | Path                                            | Auth                                                                                                  |
| ------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `PUT`  | `/api/v1/live-activities`                       | Bearer JWT — upsert token + schedule updates                                                          |
| `PUT`  | `/api/v1/live-activities/:activityId/lifecycle` | Bearer JWT — ended/dismissed → cancel jobs                                                            |
| `POST` | `/api/v1/live-activities/internal/deliver`      | QStash signature (`upstash-signature` + raw body), checked before the body is parsed (unsigned → 401) |
| `POST` | `/api/v1/live-activities/internal/dispatch-due` | `Authorization: Bearer $LIVE_ACTIVITY_CRON_SECRET`                                                    |

Regenerate client after OpenAPI changes: `pnpm generate:api`.

## Operational notes

- **Phase windows:** ~15 min Mark Salah → ~30 min after-Salah → upcoming (see `LIVE_ACTIVITY_*_WINDOW_MS` in app + docs in NATIVE_SURFACES).
- **Adhan lead:** the client schedules ActivityKit jobs ~20s before each boundary (`LIVE_ACTIVITY_PUSH_LEAD_MS`) so APNs can replace `Text(timerInterval:)` before it freezes at 00:00. Native `staleDate` for upcoming is `targetDate + 120s`, not the countdown end.
- **Idempotency:** deliver claims `pending` → `processing` atomically so QStash + cron + a future worker cannot double-send the same job. An in-flight row returns **503** (not 200) so QStash retries; `processing` leases recover after 60s. Each APNs request has a 15 s deadline (`APNS_REQUEST_TIMEOUT_MS`), well inside the lease. After QStash scheduling the API updates only `qstashMessageId` / `lastError`, so a job delivered while `publishJSON` was in flight is never written back to `pending`.
- **Retries:** a retryable failure (APNs 429/5xx, `ExpiredProviderToken`, network error / timeout) sets `nextAttemptAt` with exponential backoff (30 s doubling, capped at 15 min); after **8 attempts** (`MAX_DELIVERY_ATTEMPTS`) the job is terminal `failed` and the QStash callback answers 200 so QStash stops too. A stored token that cannot be decrypted (key / `JWT_SECRET` rotated) is not retried: the token is marked `invalid` and its jobs cancelled.
- **Deleted jobs:** a QStash callback for a job that no longer exists (re-registration deletes and recreates jobs) is a **200 no-op**, like surface push, so QStash does not retry it.
- **Limits (API-SEC-2):** `PUT /live-activities` allows **30 registrations per account per hour** (429 beyond; same limiter as surface push) and **5 active activities per account** — registering a sixth ends the oldest (its jobs and QStash messages are cancelled), bounding pending jobs to 5 × 24.
- **QStash:** `notBefore` unix seconds + `retryDelay` backoff. Slightly early callbacks are accepted (90s tolerance). Exhaust / schedule errors leave the job `pending`; cron drains it.
- **Ordering:** a job is cancelled ("Superseded by a newer due phase") when a later boundary for the same activity is already due or delivered, so a retried/late push never rolls the lock screen back to an older phase. Stores implement `hasNewerDueJob`.
- **BadDeviceToken / 410:** token marked `invalid`; remaining jobs cancelled. `ExpiredProviderToken` refreshes the cached APNs JWT and retries.
- **Duplicate boundaries:** a registration carrying the same `(phase, executeAt)` twice keeps the last entry (last write wins) instead of tripping `live_activity_push_jobs_phase_unique`.
- **Account switch:** re-registering an `activityId` from another account is allowed only when the request carries the same ActivityKit token (proof of device possession); otherwise 403.
- **Retention:** `expired`, `ended`, and `invalid` token rows (encrypted tokens) are deleted after 7 days.
- **Client:** registrations and lifecycle calls are serialized on device so overlapping PUTs cannot interleave server-side.
- **ActivityKit lifetime:** ~8h; schedules are capped; expired rows cleaned after retention.
- **Scale:** prayer-time spikes create many _due_ jobs, not “all users.” If backlog grows (latency ≫ cron interval), raise frequency/batch or add a worker (below) — not BullMQ by default.

## Checklist (ship remote push)

- [ ] APNs vars on API
- [ ] `LIVE_ACTIVITY_CRON_SECRET` + cron every 1–5 min
- [ ] (Optional) QStash vars + `API_PUBLIC_URL`
- [ ] Migration applied
- [ ] iOS build with ActivityKit push token path
- [ ] Smoke: enable LA → background/kill app → phase boundary updates via push

---

## Not planned: Fly.io worker (D60)

**Dropped on 2026-11-25 (D60):** QStash + cron is the delivery path. The design below is kept for reference only, in case a new decision reopens it.

**Original trigger:** measured backlog under prayer-time spikes (due jobs not draining within acceptable latency), or you want a long-running poller independent of Vercel function timeouts.

**Do not add Redis/BullMQ** unless you need multi-job-type delayed queues beyond “DB + poll.” The shared package already supports Postgres-poll delivery.

### Target shape

```
Nest (Vercel): registration + optional QStash publish
Postgres (Supabase): jobs source of truth
Fly Machine: loop dispatchDueLiveActivityJobs (or call internal dispatch with secret)
APNs ← @munib-tracker/live-activity-delivery
```

Optional Redis (redis.io / Upstash Redis) only if you later add BullMQ for other workloads.

### Implementation sketch

1. New app or script (e.g. `apps/live-activity-worker`) depending on `@munib-tracker/live-activity-delivery` (+ Drizzle/`pg` or reuse TypeORM).
2. Implement `LiveActivityJobStore` against Supabase (same tables). Prefer atomic claim (`UPDATE … WHERE status = 'pending'` or `FOR UPDATE SKIP LOCKED`).
3. Env on Fly (same secrets as API):

   | Var                                                | Purpose                                                                            |
   | -------------------------------------------------- | ---------------------------------------------------------------------------------- |
   | `DATABASE_URL`                                     | Supabase session/pooler URL suitable for a long-lived process                      |
   | `APNS_*`                                           | Same as API                                                                        |
   | `ACTIVITYKIT_TOKEN_ENCRYPTION_KEY` or `JWT_SECRET` | Must match API so ciphertext decrypts                                              |
   | Optional                                           | Drop or stop publishing QStash once worker is primary; keep cron briefly as backup |

4. Worker loop:

```ts
import {
  ApnsLiveActivityClient,
  dispatchDueLiveActivityJobs,
  resolveActivityKitEncryptionKey,
} from "@munib-tracker/live-activity-delivery";

const apns = ApnsLiveActivityClient.fromEnv(process.env);
const encryptionKey = resolveActivityKitEncryptionKey({
  encryptionKeyBase64: process.env.ACTIVITYKIT_TOKEN_ENCRYPTION_KEY,
  jwtSecret: process.env.JWT_SECRET!,
});

for (;;) {
  await dispatchDueLiveActivityJobs({ store, apns, encryptionKey });
  await sleep(5_000); // or wake on NOTIFY / shorter when backlog > 0
}
```

5. Fly deploy: smallest always-on shared Machine (~$2–6/mo typical; no lasting free always-on for new orgs). Worker usually needs **no** public IPv4.
6. Cutover: run worker + cron together → confirm drain → disable QStash scheduling if unused → optionally retire cron once worker is trusted.
7. Nest stays on Vercel for HTTP; do **not** host the poller inside the serverless Nest process.

### Cost / ops reminder

| Host   | Always-on worker                                                |
| ------ | --------------------------------------------------------------- |
| Fly.io | Usage-based; small shared VM ~$2–6/mo                           |
| Render | Background workers start ~Starter (~$7/mo); no free worker tier |

Package reference: [`packages/live-activity-delivery/README.md`](../packages/live-activity-delivery/README.md).
