# Architecture Review

Part of the engineering audit of the Munib Tracker monorepo. The full description of what exists (apps, packages, integrations, data stores, jobs) is in [`CODEBASE_INVENTORY.md`](CODEBASE_INVENTORY.md); this document does not repeat it. Related: [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md), [`CODE_QUALITY_REPORT.md`](CODE_QUALITY_REPORT.md), [`PERFORMANCE_AUDIT.md`](PERFORMANCE_AUDIT.md), [`BACKGROUND_JOBS_AND_NOTIFICATIONS.md`](BACKGROUND_JOBS_AND_NOTIFICATIONS.md), [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

Basis: static review of the `develop` working tree on 2026-11-30 (including uncommitted work from other sessions). No deployed environment was examined, so statements about production behaviour (Redis present, pooler mode, Vercel env scoping) are marked as unverified where they matter.

## 1. Current architecture in brief

| Layer                                                       | What it is                                                                                                                                                                                              | Notes relevant to this review                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Product app, [`apps/app`](../../apps/app)                   | Expo SDK 58: iOS, Android, Web/PWA, Apple TV, Android TV from one codebase. Offline-first: AsyncStorage repositories, a zero-dependency store layer, bundled religious content, cache-first CDN fetches | Local data is the source of truth; cloud sync is an optional overlay for linked accounts. React Compiler is enabled under Metro               |
| API, [`apps/api`](../../apps/api)                           | NestJS 12 on Vercel serverless (Node 22 pinned), TypeORM on Postgres (Supabase), optional Redis, QStash for delayed delivery                                                                            | DDL owned by TypeORM migrations, run during the Vercel build (DEPLOY-1). No `crons` in any `vercel.json`; schedules are an external scheduler |
| Admin, [`apps/admin`](../../apps/admin)                     | Next.js ops console using Drizzle against the same Postgres database                                                                                                                                    | Drizzle schema in [`packages/db`](../../packages/db) mirrors TypeORM by hand. Sends broadcasts itself (own push code)                         |
| Marketing, [`apps/marketing-web`](../../apps/marketing-web) | Next.js landing site; one write path (`/api/contact`) into the shared database                                                                                                                          | Holds the full-privilege `DATABASE_URL` (MKT-4)                                                                                               |
| Shared packages, [`packages/`](../../packages)              | `shared` (types, constants, validators, broadcast contracts), `db`, delivery clients (`live-activity-delivery`, `surface-push-delivery`), `api-client` (Orval), `theme`, tooling configs                | Used by all four apps; some logic exists twice (PKG-15)                                                                                       |
| Background work                                             | Live Activity and surface push through QStash plus cron backstop; admin broadcasts through an external cron; circle digests and retention piggyback on the surface cron                                 | Full inventory in [`BACKGROUND_JOBS_AND_NOTIFICATIONS.md`](BACKGROUND_JOBS_AND_NOTIFICATIONS.md)                                              |

## 2. Strengths

These were verified in the audit and should be preserved when changing the areas around them.

- **Layered authorization that does not depend on the edge.** The API loads the session row on every request; the admin console re-checks session and role inside every action and page; the proxy is a UX redirect only. No IDOR and no SQL injection were found.
- **Atomic claims for delivery work.** Live Activity and surface push jobs are claimed with conditional `UPDATE ... WHERE status='pending'`, with lease recovery and QStash signature verification that fails closed. Invite, child-link and nearby tokens are single-use via conditional UPDATE.
- **Secrets hygiene.** Refresh tokens, invite codes and link tokens are hashed at rest; ActivityKit tokens are AES-GCM encrypted; cron secrets compared in constant time and refuse when unset; production boot refuses weak secrets.
- **Offline-first design with explicit decisions.** Local data layer has per-key locks and a serial tracker mutation queue; D-numbered decisions (`docs/DECISIONS.md`) record trade-offs such as D47 (sign-out keeps local data).
- **Notification budget and dedupe.** The 60-slot reminder budget, `(userId, dedupeKey)` unique inbox rows and superseding of older Live Activity phases are sound.
- **Supply-chain controls.** Install-script allowlist, release-age quarantine, `pnpm audit` clean, per-app semver releases, CodeQL, no-network test guard.
- **Mobile platform hygiene.** SecureStore for tokens, non-exported Android receivers, immutable `PendingIntent`s, PKCE plus `state`, explicit confirm taps for TV pairing and circle join.
- **Pure, fuzz-checked domain code.** The inheritance (mirath) engine produced no exception and no cent-sum error across 240,000 evaluations.

## 3. Structural weaknesses revealed by the findings

Each entry states the structural cause, the findings that expose it, and the decision taken in this audit. "Fix now" means a workstream is assigned (see [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md)); "Defer" means no workstream is assigned and the reason is given. Each entry's "Decision" is the decision taken during the audit. Where the outcome differs or adds detail, the decision summary in section 4 has an "Outcome" column, updated on 2026-11-30 after remediation; see [`REMEDIATION_REPORT.md`](REMEDIATION_REPORT.md) and [`REMAINING_ISSUES.md`](REMAINING_ISSUES.md).

### 3.1 Sync cursor uses the client clock, not a server clock

- **Cause.** `sync_records.updatedAt` is the originating device's edit time and is also the last-write-wins clock. The pull cursor is the server time of the receiver's last pull, but the delta filter compares it with `updatedAt` ([`sync.service.ts`](../../apps/api/src/sync/sync.service.ts), [`sync-engine.ts`](../../apps/app/src/sync/sync-engine.ts)). A record pushed after another device's last pull, but stamped with an earlier edit time, is never returned to that device's delta pulls. Tombstones are affected the same way, so deletions can fail to propagate.
- **Findings.** DB-1 (High; verified independently by the lead), DB-4 (the new index it needs), DB-5 (Drizzle mirror drift on the same table).
- **Decision.** Fix now (Cloud sync workstream). Add a server-assigned change marker (`serverUpdatedAt` or `changeSeq`), filter, order and return the cursor from it, keep `updatedAt` for last-write-wins only; migration plus Drizzle mirror update. A client-side overlap on `since` is a mitigation only and does not cover long offline edits. Existing tests encode the current semantics and need updating.

### 3.2 Sync push is check-then-write, row by row

- **Cause.** `SyncService.push` reads each stored row then calls `save()` outside any transaction: up to about 1,000 sequential queries per 500-change push; two concurrent pushes can both pass the last-write-wins check (the later commit wins even if older) or collide on the unique index.
- **Findings.** DB-3, API-SEC-3 (no rate limit, no storage quota, unpaginated pull).
- **Decision.** Fix now (Cloud sync). One batched `INSERT ... ON CONFLICT ... WHERE existing.updatedAt <= excluded.updatedAt` in chunks inside a transaction, combined with 3.1; add rate limits, per-record and per-user caps, and cursor pagination (contract change, regenerate the client).

### 3.3 Last-write-wins on absolute counters

- **Cause.** Qaza and roza counters sync as absolute values with the later `updatedAt` winning, so concurrent increments on two devices lose one. This is not recorded in `DECISIONS.md` as an accepted trade-off.
- **Findings.** MOB-Q-8.
- **Decision.** Fix now, queued behind the cloud-sync server work. The report's options are per-device grow-only components (a PN-counter) or deriving the remaining count from per-day logs; at minimum the decision must be recorded in `DECISIONS.md` and the conflict surfaced in the sync-status UI. The design choice is not yet made.

### 3.4 Union-merge blobs have no tombstones

- **Cause.** Flag-style blob entities (fasting days, checklists, guide progress, intentions) merge with `{...remote, ...local}`. A removal on one device is resurrected by the next pull, and clearing everything never propagates ([`blob-sync.ts`](../../apps/app/src/sync/blob-sync.ts)). Existing tests encode this behaviour.
- **Findings.** MOB-Q-3 (High).
- **Decision.** Fix now, queued behind the cloud-sync server work. Preferred: per-key tombstones with per-key timestamps (the custom `merge` hook used for notes, memorization and sessions is the pattern). Interim option noted in the report: plain last-write-wins for flag maps, which loses concurrent adds but does not resurrect deletes.

### 3.5 Per-store full-blob writes race with sync

- **Cause.** About 30 stores persist their in-memory snapshot with plain `writeJSON`, outside the per-key lock that `updateJSON` provides, so they can overwrite data that sync merged to disk but has not yet reloaded into memory. A module-global suppression counter can also mute unrelated local change signals during a sync apply. Checklist toggles build the next state from a pre-await snapshot.
- **Findings.** MOB-Q-7, MOB-Q-20, MOB-Q-21, MOB-Q-22 (location store), MOB-Q-2 (past-day Salah edits use today's in-memory state as "previous").
- **Decision.** MOB-Q-7, MOB-Q-8, MOB-Q-20 and MOB-Q-3 are queued behind the cloud-sync workstream; MOB-Q-2, MOB-Q-21, MOB-Q-22 are in the Mobile data correctness workstream. The structural fix is a shared store helper that routes mutations through locked read-modify-write; whether to introduce one `createBlobStore` is part of the MOB-Q-7 work.

### 3.6 Admin and API share one database with two hand-maintained schema definitions

- **Cause.** DDL is owned by TypeORM migrations in the API; the admin console and marketing site use a Drizzle mirror in `packages/db`. Nothing checks that they agree. The `sync_records` mirror declares a jsonb column, a foreign key and two indexes that do not exist in the database. The API and admin also open independent pools against the same Postgres. Timestamps are `timestamp without time zone` in all migrations with TypeORM and Drizzle reading them under different assumptions.
- **Findings.** DB-5 (mirror drift), DB-6 (timestamps), DB-4 (missing indexes on `push_tokens.token`, `auth_sessions.userId`), DB-2 (pooling), MKT-4 (marketing holds the full-privilege URL), API-SEC-10 (new column needs migration plus mirror), PKG-1 and ADM-7 (the admin has its own copy of push validation).
- **Decision.**
  - Fix now: DB-5 (make the mirror match the DDL; add a drift test where CI allows), DB-4 (concurrent indexes), DB-2 (pool size, statement timeout, transaction pooler guidance).
  - Open (not code): DB-6 (move to `timestamptz` per table in a quiet window; interim `TZ=UTC` guard) and MKT-4 (dedicated Postgres role).
  - Defer: collapsing to a single schema source. It is not assigned to any workstream; the drift test is the proposed guard until a decision is made.

### 3.7 Rate limits fall back to per-process memory on serverless

- **Cause.** `durable-rate-limit` degrades to an in-memory map when Redis is unset or down. On Vercel each instance has its own map that resets on cold start. Production env validation does not require Redis. The same applies to the TV pairing store, the in-memory "first open" dedupe and the digest 15-minute throttle (per process).
- **Findings.** API-SEC-6, API-SEC-13 (health exposes whether Redis is down), API-SEC-1 (pairing store), JOB-9 (digest scans per instance), ADM-1 (admin broadcast lock fails open without Redis).
- **Decision.** Fix now (API auth workstream): require `REDIS_URL` when running on Vercel or log loudly; consider fail-closed limiters for TV poll, child-link redeem and invite join. Whether production sets `REDIS_URL` could not be verified.

### 3.8 No in-process scheduler: every job depends on an external trigger

- **Cause.** There are no `crons` in any `vercel.json`. Live Activity, surface push and admin broadcast crons are hit by an external scheduler; delayed delivery relies on QStash. Consequences: no attempt cap or backoff in the cron path, no run records or readiness probe on the API side, a documented `CRON_DISABLED` kill switch the code ignores, and a single stalled outbound call can block a whole tick.
- **Findings.** JOB-3, JOB-4, JOB-7, JOB-8, JOB-1, ADM-3, ADM-4, DB-2.
- **Decision.** Keep the external-trigger model (a Fly worker is already a documented later option; replacing it is out of scope). Fix now (Push/jobs and Admin workstreams): timeouts, attempt cap and backoff, aggregated per-tick logging and a readiness endpoint, enforce the kill switch. Defer: moving to a worker process.

### 3.9 Admin broadcast fan-out has no claim and the push is not gated on the inbox insert

- **Cause.** The admin broadcast processor reads a cursor, lists users and pushes to every token in the batch, with no atomic per-broadcast claim and no ledger of who was pushed. The Redis lock covers cron against cron only and fails open. Scheduling by "user local time" runs on the UTC wall clock because no per-user timezone is stored.
- **Findings.** ADM-1, JOB-2 (same issue seen from the API side), ADM-2, ADM-4, JOB-1 (same as ADM-4), PKG-6 (midnight wrap), PKG-8 (UTC parsing), ADM-14.
- **Decision.** Fix now (Admin workstream: ADM-1 to ADM-16, ADM-19, JOB-1, JOB-2; Shared packages for PKG-6 and PKG-8). The pattern to reuse is the claim / lease already shipped in the two delivery packages. The product decisions ADM-17 (approval gate) and ADM-18 (RBAC breadth) are open.

### 3.10 Delivery clients have no outbound timeouts, and clients have no request timeouts

- **Cause.** Expo and Web Push calls, the admin push sender, `apiFetch` and `fetchStaticJson` set no abort signal. A stalled call outlives the 2-minute job lease (duplicate delivery), blocks the cron tick and the work in its `finally`, and on mobile wedges the sync re-entrancy guard for the whole session. The scripture CDN mirror fallback never runs when the first host hangs.
- **Findings.** JOB-3, MOB-Q-6, PKG-2, PKG-12.
- **Decision.** Fix now (Push/jobs; Mobile security workstream for MOB-Q-6; Shared packages for PKG-2 and PKG-12). Provider timeouts must stay well under the lease.

### 3.11 Duplicated logic across packages and apps

- **Cause.** Validators and helpers exist in more than one place with different strictness, so a hardening in one copy does not reach the others. Examples: `isValidWebPushSubscription` (shared vs `surface-push-delivery`), `isValidExpoPushToken`, colour helpers (theme vs app), `isLoopbackHost` (three copies), date helpers with mixed local/UTC semantics, the broadcast schema that exists only in admin.
- **Findings.** PKG-15, PKG-1, PKG-7, MOB-Q-30 (duplicate clocks), MOB-Q-28 (four Learn screens), MOB-Q-33.
- **Decision.** Fix now where a finding is attached (Shared packages workstream: PKG-1..21). Prefer one exported strict implementation per concept and a type-level equality check where a copy is unavoidable.

### 3.12 React Compiler is enabled in Metro but not in Jest

- **Cause.** `babel-preset-expo` turns the compiler on only for Metro (`caller.supportsReactCompiler`), so no unit test exercises compiled output. About 88 `useMemo` / `useCallback` sites carry a manual dependency array whose "cache-buster" entries the compiler discards, so localized or content-derived lists freeze at first render; 401 of 2,304 functions bail out entirely, including the heaviest screens.
- **Findings.** MOB-Q-4 (High), MOB-Q-11, MOB-Q-12, MOB-Q-13, MOB-Q-14, MOB-Q-31.
- **Decision.** Fix now (React Compiler dependencies workstream: MOB-Q-4, 11, 12, 13, 14, 31). Make reactive inputs real arguments to accessors (or opt files out with `"use no memo"`). The report also proposes a CI scan that compiles `src/**` and flags manual dependency arrays that the compiled guard omits, and optionally enabling the compiler in Jest for selected suites; neither is assigned to a workstream. The project's policy is not to add new CI jobs, so the scan would need to run inside an existing check or as a local script.

### 3.13 Tracker store recomputes the full history for any write

- **Cause.** Any tracker mutation, including each tasbeeh tap, triggers a full `recompute` that reads and parses all logs (about 13 AsyncStorage reads); `KeyedCollection` has no in-memory cache; each write replaces every derived object so all subscribers re-render.
- **Findings.** MOB-Q-5 (High), MOB-Q-27 (statistics screen re-reads the same data four times).
- **Decision.** Fix now (Mobile data correctness: MOB-Q-5). Split IO from a pure `deriveTrackerState`, patch only the zikr slice per tap and coalesce one trailing refresh. MOB-Q-27 is in the screen refactor workstream.

### 3.14 Client-supplied scheduling inputs and unbounded per-account resources

- **Cause.** Surface-push `executeAt`, `staleAt` and `expiresAt` have no horizon check; Live Activity, push token and sync registrations have no per-user caps or limiters in places; guest accounts are free.
- **Findings.** JOB-4, API-SEC-2, API-SEC-3, API-SEC-4, API-SEC-11.
- **Decision.** Fix now (API auth, Cloud sync and Push/jobs workstreams).

### 3.15 Bundle structure: barrel imports and no `sideEffects` flags

- **Cause.** No package declares `"sideEffects": false`; apps import wide barrels (581 imports of `shared/types`, 236 of `shared/utils`, 171 of `shared/constants`). Metro does not tree-shake module exports, so unused exports appear in the web common chunk. `provider.tsx` in `api-client` creates a query client at import.
- **Findings.** PKG-13 (Medium; no bundle analysis was run), MOB-Q-29 and MOB-Q-32 (dead exports that ship).
- **Decision.** Fix now (Shared packages: PKG-13; Screen refactors / dead-code sweep). Bundle impact is unmeasured; see [`PERFORMANCE_AUDIT.md`](PERFORMANCE_AUDIT.md).

### 3.16 TypeScript strictness is not uniform

- **Cause.** `apps/admin` and `apps/app` do not extend `@munib-tracker/typescript-config`, so `noUncheckedIndexedAccess` is on for packages, API and marketing but not for the apps that consume the same shared code. `nestjs.json` is not in the package `exports` map.
- **Findings.** PKG-14.
- **Decision.** Partially done within the Shared packages workstream: base options tightened; moving app and admin onto the shared config is gated on measuring the new error counts first, so it is not committed. Remaining work is a decision once those counts are known.

### 3.17 Critical pipelines have little or no test coverage

- **Cause.** The admin broadcast processor, cron picker and completion logic have no tests and are excluded from coverage; `api-client` has zero tests of its own; none of the existing mobile tests exercise the React Compiler; several existing tests encode the defective behaviour (DB-1, MOB-Q-1, MOB-Q-3).
- **Findings.** ADM-1, ADM-2, ADM-4, JOB-1, JOB-2, DB-1, MOB-Q-1, MOB-Q-3, PKG-21.
- **Decision.** Each fix in the relevant workstream must include tests for the new behaviour and replace tests that encode the old behaviour. This is a requirement on the workstreams, not a separate item.

### 3.18 Key derivation from a single secret

- **Cause.** Cookie sealing, member-id and match-code keys are all derived from `JWT_SECRET`; one leak compromises all and rotation changes all.
- **Findings.** API-SEC-15 (documented, accepted by the original authors).
- **Decision.** Defer; not assigned. The report treats it as accepted. Revisit with any key-management change.

## 4. Decision summary

| Weakness                                 | Findings                            | Decision                                                                                      | Outcome                                                                                                                                                         |
| ---------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 Client-clock sync cursor             | DB-1, DB-4, DB-5                    | Fix now (Cloud sync)                                                                          | Fixed: server-assigned `serverUpdatedAt` cursor stamped by a trigger; migration `1720000020000` not yet run on real Postgres                                    |
| 3.2 Row-by-row sync push                 | DB-3, API-SEC-3                     | Fix now (Cloud sync)                                                                          | Fixed: one transaction, batched upsert with the last-write-wins rule in the statement; rate limits, quotas and optional pagination                              |
| 3.3 LWW absolute counters                | MOB-Q-8                             | Fix now, queued behind 3.1/3.2; design not yet chosen                                         | Fixed: operation log (`qaza_ops`), rule "set wins, later operations apply", recorded as D78. `qaza_daily_progress` merges per day instead                       |
| 3.4 Union merge without tombstones       | MOB-Q-3                             | Fix now, queued behind 3.1/3.2                                                                | Fixed: per-item merge with tombstones; removals propagate only between updated devices                                                                          |
| 3.5 Store writes race with sync          | MOB-Q-7, 20, 21, 22, 2              | Fix now (queued or Mobile data correctness)                                                   | Fixed: store writes are rebased on sync-merged data in `db/store.ts` (no per-store helper); suppression scoped per key                                          |
| 3.6 Dual schema, shared DB               | DB-5, DB-6, DB-4, DB-2, MKT-4       | Fix DB-5, DB-4, DB-2 now; DB-6 and MKT-4 open (infrastructure); single schema source deferred | DB-5, DB-4, DB-2 fixed and the mirror updated for all five new migrations; no drift test added; DB-6, MKT-4 and the single schema source remain open            |
| 3.7 Rate-limit memory fallback           | API-SEC-6, API-SEC-13               | Fix now (API auth)                                                                            | Partially fixed: production boot warning only; the fallback itself remains and `REDIS_URL` in production is an owner action                                     |
| 3.8 External-only scheduling             | JOB-1, 3, 4, 7, 8, ADM-3            | Keep model; fix gaps now; worker deferred                                                     | Gaps fixed (timeouts, backoff, attempt cap, logging, kill switch); no readiness endpoint; worker still deferred                                                 |
| 3.9 Broadcast fan-out                    | ADM-1, 2, 4, 14, JOB-1, 2, PKG-6, 8 | Fix now (Admin, Shared packages); ADM-17/18 open                                              | Fixed: atomic per-batch claim; per-user time zones with a delivery claim table (`admin_broadcast_deliveries`); ADM-17 and ADM-18 decided by the owner and built |
| 3.10 No timeouts                         | JOB-3, MOB-Q-6, PKG-2, PKG-12       | Fix now                                                                                       | Fixed; native Qur'an font downloads still have no timeout                                                                                                       |
| 3.11 Duplicated logic                    | PKG-15, PKG-1, PKG-7                | Fix now (Shared packages)                                                                     | Partially fixed: the push validators are still duplicated between shared and surface-push-delivery (a test pins the two lists equal)                            |
| 3.12 Compiler not in Jest                | MOB-Q-4, 11, 12, 13, 14, 31         | Fix now; CI scan not assigned                                                                 | Fixed with a keyed-reader pattern and a Jest source guard (`memo-deps-guard.test.ts`); the compiler still does not run in Jest                                  |
| 3.13 Full recompute per write            | MOB-Q-5, 27                         | Fix now                                                                                       | Fixed for tasbeeh taps by buffering writes; the pure `deriveTrackerState` split was not done                                                                    |
| 3.14 Client-controlled horizons and caps | JOB-4, API-SEC-2, 3, 4, 11          | Fix now                                                                                       | Fixed; surface targets still move to whoever presents the token (API-SEC-4)                                                                                     |
| 3.15 Barrels, no sideEffects             | PKG-13, MOB-Q-29, 32                | Fix now; impact unmeasured                                                                    | Fixed (`sideEffects` flags, 50 dead exports removed); bundle impact still unmeasured                                                                            |
| 3.16 tsconfig not shared                 | PKG-14                              | Partly done; remainder pending measurement                                                    | Stricter flags on for packages, API, marketing and admin; `apps/app` in progress at time of writing; apps do not extend the shared base                         |
| 3.17 Test coverage of critical pipelines | see 3.17                            | Required of each workstream                                                                   | Tests added by every workstream; no two-device, real-Postgres or on-device tests                                                                                |
| 3.18 Single-secret key derivation        | API-SEC-15                          | Defer (accepted)                                                                              | Unchanged                                                                                                                                                       |
