# Native surfaces (widgets, Live Activities, voice, watch)

Native home-screen widgets, Live Activities, Siri/Assistant shortcuts, Apple Watch,
and Wear OS companion surfaces share the **`appSurfaces`** architecture.

**TV note:** Apple TV / Android TV run the **full Expo app** (not companions). When
`EXPO_TV=1`, phone-only plugins (widgets, Watch, Wear, App Intents, quick actions)
are omitted — see [`TV.md`](./TV.md).

## Architecture

| Layer                  | Path                                                                                           | Role                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Quick actions registry | `src/lib/appSurfaces/quickActions/`                                                            | Icon long-press shortcuts (NF-1.30)                                  |
| Intent registry        | `src/lib/appSurfaces/intents/registry.ts`                                                      | Siri / Assistant phrase catalog (NF-2.15)                            |
| Widget snapshot        | `src/lib/appSurfaces/widgets/buildWidgetSnapshot.ts`                                           | Localized schedule + status JSON                                     |
| Shared storage         | `src/lib/appSurfaces/widgets/snapshotStorage.ts`                                               | AsyncStorage + iOS App Group                                         |
| External commands      | `src/lib/external-commands/`                                                                   | Mark-prayed queue + JS executor                                      |
| Native command module  | `modules/munib-external-commands/`                                                             | App Group queue, WatchConnectivity snapshot push, Wear snapshot push |
| Wear listener          | `modules/munib-wear/`                                                                          | Wear OS message → command queue                                      |
| iOS WidgetKit          | `targets/munib-tracker-widgets/`                                                               | Home + lock-screen widgets + Live Activity UI                        |
| iOS App Intents        | `targets/munib-tracker-intents/`                                                               | Siri background mark + navigation (NF-2.15)                          |
| Apple Watch            | `targets/munib-tracker-watch/`                                                                 | SwiftUI schedule + mark (NF-2.14)                                    |
| Watch complications    | `targets/munib-tracker-watch-widgets/`                                                         | WidgetKit face complications (NF-2.14)                               |
| Live Activity control  | `modules/munib-live-activity/`                                                                 | ActivityKit start/update/end                                         |
| Config plugins         | `plugins/homeScreenSurfaces.cjs`, `withExternalCommands.cjs`, `withWearOs.cjs`                 | Native project wiring                                                |
| Salah focus lock       | `modules/munib-focus-lock/` + `targets/munib-tracker-focus-*`                                  | NF-3.13 hard block (see below)                                       |
| Nearby join (BLE)      | `modules/munib-nearby/`                                                                        | NF-3.25 circle invites between nearby phones (see below)             |
| Hooks                  | `use-app-quick-actions.ts`, `use-widget-snapshot-sync.ts`, `use-external-command-processor.ts` | Sync + drain loops                                                   |

**App Group:** `group.app.munibtracker.widgets`

| Key                   | Purpose                                                    |
| --------------------- | ---------------------------------------------------------- |
| `widget_snapshot_v1`  | Widget / watch read model                                  |
| `pending_commands_v1` | Siri / watch / wear / assistant / **widget** mark commands |
| `app_lock_enabled_v1` | App Lock on (1) / off (0), mirrored by JS — see below      |

Android keeps the queue and the App Lock flag in the `munib_external_commands` SharedPreferences
under the same key names.

### Command timestamps (`enqueuedAt`, MOB-Q-1) — native side untested on device

Both native queues (`targets/_shared/ExternalCommandQueue.swift` `appendCommandJson`, Kotlin
`ExternalCommandQueue.append`) stamp every command with `enqueuedAt` (epoch ms) when it is written,
unless it already has one. Every enqueue site goes through them: Siri / App Intents, widget and
Control buttons, the Live Activity intent, the Watch bridge, Android broadcasts (widget, Wear), the
ongoing notification and JS `enqueueCommand` (notification action, `/mark-current`). Watch and Wear
marks are stamped when the phone receives them, not at the wrist tap (they are explicit
`mark-prayer`s anyway, D71).

`handleExternalCommand` judges a command **as of `enqueuedAt`** (`commandIssuedAt`): "mark current"
resolves the Salah running at the tap, a named mark's day must be the issue day or the day before
(`MARK_COMMAND_MAX_DAYS_BACK`), and "not started" is checked at the tap. A stamp that is missing
(older native build, items queued before an update), not a number, in the future or older than
`ENQUEUED_AT_MAX_AGE_MS` (= the 7-day auto-qaza look-back) is ignored and the command is judged at
drain time, exactly as before. Status: [Untested native changes](#untested-native-changes--device-qa-before-release).

### App Lock and native surfaces (MOB-SEC-9 / MOB-SEC-15) — untested on device

`AppLockNativeSync` (rendered by `PinLockGate`) mirrors App Lock ("on" = enabled with a stored PIN,
same as the privacy cover) once the PIN state has loaded and on every change, via
`features/pin-lock/lib/app-lock-native.ts`:

- **Android phone:** `setSecureWindow` sets / clears `FLAG_SECURE` on the main activity's window on
  the UI thread (blank recents thumbnail, no screenshots), re-applied on every foreground;
  `setAppLockEnabled` writes the prefs flag. While it is on, the ongoing notification's Mark action
  opens `/mark-current` (PIN first) instead of marking in the background. The home-screen and
  lock-screen widget Mark control renders as an open-app link to `/mark-current` (the headless
  renderer reads the flag through `isAppLockEnabled`), and `ExternalCommandReceiver` refuses every
  mark broadcast (Wear, a stale widget render, the focus-lock overlay).
- **iOS:** ExtensionStorage writes `app_lock_enabled_v1` to the App Group and reloads widgets +
  controls. While it is on: Siri "Mark my Salah" / "Mark a Salah" queue nothing and answer "Munib
  Tracker is locked. Open the app to mark your Salah." (localized: `AppIntents.xcstrings`, generated from
  `externalCommands.siriLocked`); widget Mark buttons are hidden (the tap opens
  the app through `widgetURL`); the Live Activity's Mark Salah becomes the `/mark-current` deep link;
  the widget / control / Live Activity intents themselves refuse to queue (stale renders, the iOS 18
  Mark control). `authenticationPolicy` is not used: it is a static, build-time value and can't
  follow the in-app setting. With App Lock off nothing changes.
- **Salah reminder "Mark prayed" (both platforms):** `setReminderMarkActionOpensApp` re-registers
  the `prayer_now` category whenever App Lock changes. While it is on, Mark uses
  `opensAppToForeground: true` (plus `isAuthenticationRequired: true` on iOS), and the JS handler
  opens `/mark-current` instead of queueing a mark. Snooze is unchanged.
- **Apple Watch / Wear OS:** the snapshot carries `appLocked` and `strings.appLocked` ("Open Munib
  Tracker on your phone to mark", 24 locales). The watch apps and tiles then show no Mark and
  show that line instead. The phone is the authoritative check: the iOS watch bridge and the
  Android receiver drop watch marks, and the JS drain refuses `watch` / `wear` marks.
- **JS backstop (every path, old native builds too):** `useExternalCommandProcessor` leaves the
  native queue untouched until the PIN state has loaded, and, with App Lock on, while the PIN gate
  is up or the app isn't in the foreground. Held commands stay in the durable native queue (a kill
  loses nothing) and are applied after unlock, judged as of their `enqueuedAt`. A command the
  handler defers is put back into the native queue.
- TV, web, Expo Go: no-op (the module isn't linked on TV).

**Telling the user.** Turning App Lock on now starts with a "What changes with App lock" step
(inside the PIN sheet, before the keypad; Cancel enables nothing). It lists only what applies on
this device, from the pure `appLockLimitsFor()` (`features/pin-lock/lib/app-lock-limits.ts`): PIN
on open; hidden in the app switcher (iOS) or hidden in recents with screenshots and recordings
blocked (Android); Marks from widgets, the Live Activity / ongoing notification, Salah reminders,
the Android launcher shortcut and focus lock open the app, then the user confirms after the PIN;
the iOS reminder action also needs the device unlocked; Siri / Shortcuts can't mark (iOS); Apple
Watch (iOS) or Wear OS (Android) can't mark; a mark that arrives while locked waits until unlock.
TV gets no list (App Lock isn't offered there). Web has its own list: PIN on load and on return to the tab after the relock delay, content hidden while the tab is hidden, the PIN works only in this browser, clearing site data turns it off (and erases the data), and what a browser lock can't protect against (extensions / other software). The same list is the "What App lock
changes" row on `/settings/app-lock`, and people who had App Lock on before this shipped see it
once as a sheet the next time they open that screen (`DB_KEYS.appLockLimitsNoticeSeen`,
device-local; also set when someone passes the enable-flow step). Keep the list in step with this
section when App Lock's behaviour changes.

**App Lock on web (PWA too).** `features/pin-lock/lib/web-pin-record.ts` keeps one record (PIN
hash, enabled, failed attempts, lockout, relock delay) sealed with the browser's device key
(`lib/storage/device-key`, AAD `app-lock:pin`) under `munib.pinLock.record.v1`; it exists only while
App Lock is on. Every page load starts locked; react-native-web's AppState follows Page
Visibility, so the native relock delay applies to "tab hidden → shown" and the privacy cover shows
while the tab is hidden. Writes run under `navigator.locks` (two tabs can't lose a failed attempt)
and a `BroadcastChannel` carries lock / unlock / record changes to the other tabs. No biometrics
(WebAuthn out of scope). A private window without IndexedDB (`session` key) doesn't offer App
Lock. A record that can no longer be opened fails closed: the lock screen says so and its only
action is a confirmed reset (erases this browser's local data, as Reset app data does). Native has
no in-app "Forgot PIN"; on web, clearing the site's data is the documented way out.

## Widgets (NF-1.18)

| Widget             | iOS families                                    | Android cell                | Shows                                                               |
| ------------------ | ----------------------------------------------- | --------------------------- | ------------------------------------------------------------------- |
| **Next Salah**     | small, medium, lock-screen accessory            | 4×2                         | Next Salah name, time, live countdown                               |
| **Schedule**       | small, medium, large, lock-screen               | 4×4                         | Today's five obligatory times (status dots + labels)                |
| **Progress**       | small, medium, lock-screen circular/rectangular | 2×2                         | Fard progress (e.g. 3/5) + bar + Mark                               |
| **Salah streak**   | small, medium, lock-screen                      | 2×2                         | Current obligatory streak                                           |
| **Qaza**           | small, medium, lock-screen                      | 4×2                         | Remaining debt + today's make-up progress                           |
| **Ramadan**        | small, medium, lock-screen                      | 4×2                         | Suhoor / iftar + live countdown                                     |
| **Khatm**          | small, medium, lock-screen                      | 4×2                         | Reading-plan % and today's quota                                    |
| **Daily hadith**   | small, medium, large, lock-screen               | 4×2                         | Today's Nawawi hadith (localized meaning)                           |
| **Islamic date**   | small, medium, lock-screen                      | 2×2                         | Hijri + Gregorian                                                   |
| **Qibla**          | small, medium, lock-screen                      | 2×2                         | Static bearing toward the Kaaba                                     |
| **Tasbeeh glance** | small, lock-screen accessory                    | 2×2                         | Today's custom tasbeeh count/target (most recently updated counter) |
| **Jumu'ah**        | small, medium, lock-screen                      | 4×2 (default) / 2×2 (small) | Friday checklist progress on Fridays, else countdown in days        |
| **Adhkar**         | small, medium, lock-screen                      | 4×2                         | The adhkar set due now (morning / after Salah / evening) + progress |
| **Islamic events** | small, medium, large, lock-screen               | 4×2                         | Next Islamic dates (Ramadan, Eid, Arafah, Ashura…) with countdown   |

All Android cells resize down to a 2×1 strip (compact lock-screen layout) and up to a large card
(`minResize*` / `maxResize*` in `plugins/homeScreenSurfaces.cjs`, widget quality tier WL-2).

**Android widget corners / palette (N-10, N-13):** colours come from `widgetTokens.generated.ts`
(`plugins/generated/native-tokens.json` in plugins). The widget root is the library's
`@android:id/background`, so on API 31+ the launcher clips it to `system_app_widget_background_radius`
and the card draws square corners (`widgetCornerRadius`); below API 31 the fixed 16 / 12dp radius
applies. Picker previews (`previewLayout`) are per-widget, light + `-night`. Material You dynamic
colour is intentionally **not** adopted — widgets keep the app's accent and palette.

### Controls (iOS 18+)

`targets/munib-tracker-widgets/MunibControls.swift` — Control Center, Lock Screen bottom slots and
the Action button: **Mark Salah** (`MarkCurrentSalahWidgetIntent`, background) and **Open in Munib
Tracker** (configurable `MunibFeature`: Qibla, Tasbeeh, Qur'an, Adhkar…). The open intent
(`OpenFeatureIntent`) lives in `targets/munib-tracker-widgets/_shared/` because a control that
opens the app needs its intent in both the app and the widget extension.

### Content budgets (Apple HIG / Android sizing)

| Size                           | Budget                                                         |
| ------------------------------ | -------------------------------------------------------------- |
| Small / 2×2                    | One hero metric + one secondary line; no footer/CTA chrome     |
| Medium / 4×2                   | Hero + 1–2 supporting facts (following Salah, suhoor+iftar)    |
| Large / 4×4                    | Full schedule (5 rows) or denser hadith; optional `updatedAgo` |
| Accessory circular             | Gauge + short label                                            |
| Accessory rectangular / inline | Line + detail only                                             |

### Snapshot & relevance

- **Single data path:** JS `buildWidgetSnapshot` → `widget_snapshot_v1` (AsyncStorage + iOS App Group).
- **Location denial** only blanks location-dependent sections (next / schedule / ramadan / qibla). Streak, qaza, progress, khatm, hadith, and Hijri stay filled.
- **Live countdown (iOS):** `Text(timerInterval:)` on Next Salah and Ramadan so minutes tick between timeline reloads.
- **Time-aware between syncs:** the snapshot carries tomorrow's times (`schedule.tomorrowRows`), tomorrow's Hijri labels and the adhkar windows. `resolveSnapshotAt.ts` (Android, at render) and `targets/_shared/WidgetTimeResolver.swift` (iOS timeline entries + Siri) re-derive the next Salah after its Adhan, row statuses, the midnight rollover (0/5, tomorrow's rows), the due adhkar set and the live countdown — so widgets never show a Salah whose time has begun as "next" while the app is closed. Keep the two resolvers in step.
- **Timeline / refresh:** iOS builds one entry per Adhan, 15 and 5 minutes before the next one, adhkar window edges and midnight (each resolved for its date; ~one reload a day). Android arms up to 8 `WidgetRefreshScheduler` alarms (`scheduleWidgetRefresh`, inexact unless exact alarms are already granted) that send `ACTION_APPWIDGET_UPDATE` at the same moments; `updatePeriodMillis` (30 min) is only the fallback.
- **Freshness:** `updatedAgoLabel` is recomputed at render (`RelativeDateTimeFormatter` on iOS; `formatUpdatedAgo` on Android) so it does not freeze at write time.
- **Mark current Salah:** the Mark control targets the Salah whose time is **running** (latest begun, unmarked) — never the next one — and hides once it is prayed. iOS `MarkNamedSalahIntent` / `MarkCurrentSalahWidgetIntent` and Android's headless `MARK_CURRENT` / `MARK_PRAYER` click (no app launch, incl. Progress) → `pending_commands_v1`. Source tag: `widget`. `handleExternalCommand` rejects a named mark before its Adhan (`not_started` → "Not time yet").
- **Instant feedback (widget quality WT-3.1):** queued marks (`ExternalCommandQueue.peekAll` / `peekCommands`) are drawn as done straight away, before the app drains them; Android also redraws every widget after a Mark tap.
- **Tasbeeh glance (NF-1.18):** reads the most recently updated custom tasbeeh counter (`useTasbeehUpdatedToday`) if it was touched today; blank state opens `/tasbeeh/free`. No target set → shows the raw count with no progress bar.
- **Jumu'ah (NF-1.18):** on Fridays shows `fridayChecklistStore` progress (`completed/total`) for the local day; other days show a countdown in days to the next Jumu'ah, matching the Ramadan widget's dual-mode pattern.
- **Privacy:** location strings use `.privacySensitive()` on iOS (header summaries + next/qibla location lines).
- **Estimated times (D79, untested on device):** polar-region estimates keep their "≈" on every
  surface, add the "Estimated" caption where there is room, and are spoken as "20:34 (estimated)";
  countdowns toward them are marked "≈". The per-surface table and the device checks are in
  [Untested native changes § 6](#6-estimated-polar-times-on-native-surfaces-d79).
- **Theme:** accent from the app. When Appearance is **System**, Android emits true light+dark RemoteViews trees and iOS adapts chrome via `@Environment(\.colorScheme)`. Forced light/dark uses the snapshot theme for both slots.
- **Picker copy (all 24 locales):** iOS `Localizable.xcstrings` is generated from `widgets.gallery.*` by `scripts/generate-widget-xcstrings.mjs` (`widget-xcstrings.test.ts` fails when stale); Android `widget_gallery_strings.xml` via `plugins/withAndroidWidgetGallery.cjs` (Sorani → `b+ckb`, Indonesian → `in` + `id`).
- **Previews:** unique PNGs under `assets/images/widget-previews/`; Android 12–14 a **per-widget** `previewLayout` (own label, sample value, description, system corner radius) and Android 15 `setWidgetPreview` (rate-limited, every widget); iOS placeholder + `#Preview`.
- **Liquid Glass / tinted / StandBy:** hero values, progress fills and Mark buttons are `widgetAccentable()`; the decorative header dot hides when `showsWidgetContainerBackground` is false.

Snapshot fields are fully localized via the app `locale` (and hadith meaning via `translationLocale`). RTL locales set `isRtl` so WidgetKit / Android text align correctly.

**Native rebuild required** after Swift / Expo plugin / preview asset changes (`pnpm prebuild:app:ios` / `prebuild:app:android`).

## Live Activities (NF-1.19)

Opt-in iOS lock-screen + Dynamic Island countdown. Toggle in **Settings → Notifications → Live Activity**.

| Layer             | Path                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared attributes | `modules/munib-live-activity/ios/PrayerActivityAttributes.swift` **and** `targets/munib-tracker-widgets/PrayerActivityAttributes.swift` (byte-for-byte identical) |
| Native control    | `modules/munib-live-activity/ios/MunibLiveActivityModule.swift`                                                                                                   |
| SwiftUI UI        | `targets/munib-tracker-widgets/PrayerLiveActivity.swift`                                                                                                          |
| JS bridge         | `src/lib/live-activity/` — `syncLiveActivity()` after each widget snapshot write                                                                                  |
| Preference        | `UserPreferences.liveActivityEnabled` (default off)                                                                                                               |

**Flow:** snapshot refresh → `syncLiveActivity()` starts/updates/ends activity. Upcoming `staleDate` is ~2 minutes after adhan (not the countdown end) so the banner does not go stale at 00:00 before the QStash/APNs mark-Salah push; views use `Text(timerInterval:)` for ticking countdown while in the **upcoming** phase.

**Phase windows:** for ~15 minutes after the current Salah begins, the activity shows that Salah with **Mark Salah**; once marked (or after 15 minutes) through ~30 minutes it offers **after-Salah adhkar**; after 30 minutes it returns to the **upcoming Salah** countdown + Prepare. Qibla remains available on the expanded presentation.

**Remote updates (ActivityKit push):** activities start with `pushType: .token`. The app registers the per-activity APNs token + precomputed content-state updates at each phase boundary via `PUT /api/v1/live-activities`. Delivery uses APNs HTTP/2 through `@munib-tracker/live-activity-delivery`, scheduled with **Upstash QStash** (`notBefore`) and/or cron `POST …/internal/dispatch-due`. Full ops (env, cron, QStash free-tier fallback, future Fly.io worker): [`LIVE_ACTIVITY_PUSH.md`](./LIVE_ACTIVITY_PUSH.md). Local `Activity.update` still runs while the app is foregrounded.

**Presentations (Apple HIG):** Lock Screen + StandBy (`isActivityFullscreen`) show the active phase (upcoming countdown, Mark Salah, or after-Salah adhkar) plus a **five-dot row of today's obligatory Salah** (`daySalah`: filled = marked, ring = the Salah shown; falls back to the 3/5 bar for states without it). Dynamic Island covers compact / minimal / expanded layouts; outside the countdown, compact trailing and minimal show the phase glyph instead of a truncated clock. Actions are drawn as capsules so they read as buttons. Accent `keylineTint` ties the island to the app palette.

- **In-place Mark Salah (iOS 17+):** during the mark window the primary action is `Button(intent: MarkSalahLiveActivityIntent())` (`targets/munib-tracker-widgets/_shared/PrayerLiveActivityIntents.swift`, compiled into app + widget extension). As a `LiveActivityIntent` it runs in the app process without opening the app: it queues `mark-current-obligatory` (source `live_activity`) on the App Group queue, then `PrayerLiveActivityMarkFeedback.applyMarked()` (pod) flips the activity to `ContentState.markedState()` — the after-Salah state JS precomputed in `markedAction*` / `markedProgress*`. The next `syncLiveActivity` replaces it with the authoritative state. `.invalidatableContent()` greys the countdown/status between tap and refresh.
- **App Lock on (MOB-SEC-15, untested on device):** the button is a `Link` to `/mark-current` instead, and the intent refuses to queue; see "App Lock and native surfaces".
- **Stale:** while `context.isStale`, the caption shows `staleLabel` (`strings.staleData`) and the countdown dims.
- **"Done" badge:** after-Salah phase with the shown Salah marked shows `confirmationLabel` + `checkmark.seal.fill`.
- **Always-On:** `isLuminanceReduced` drops the capsule fills (text only).
- **Apple Watch Smart Stack / CarPlay (iOS 18+):** `.supplementalActivityFamilies([.small])`; `activityFamily == .small` renders a glance-only layout (Salah, countdown, dots — buttons are disabled there).
- **Payload budget:** new content-state fields are Swift Optionals (older pushes still decode). The API rejects content states over 3,500 bytes (`MAX_CONTENT_STATE_BYTES`); `state.test.ts` guards the size with 2-byte-script headroom.

**Requirements:** iOS **17.0+** (widget / Live Activity target `deploymentTarget`); `NSSupportsLiveActivities: true`; EAS dev/production build (not Expo Go). ActivityKit itself supports 16.2+, but Munib’s extension targets **17.0**.

**Threading (D64):** `PrayerActivityController` is `@MainActor`; the Expo functions reach it with `await` and the listener hooks hop to the main queue, so the cached activity, observer tasks and JS callbacks are never raced. JS `isRunning()` stays synchronous by reading `Activity.activities` directly.

**Attributes duplication:** ActivityKit matches by attributes type + Codable shape in both main app and widget extension — change both files together.

**Discovery banner (NF-1.19):** one-shot coach mark above the toggle in **Settings → Notifications** when the platform supports the live countdown (iOS Live Activity or Android ongoing notification) and the preference is still off. Uses `toursStore` with a dedicated id (`liveActivityDiscovery`, distinct from the `/tour` carousel ids) so it dismisses permanently once turned on or closed — `components/notifications/live-activity-discovery-banner.tsx`.

**Android Live Updates (Android 16):** Explicit **Track this Salah** on the Tracker starts a promoted ongoing notification with `ProgressStyle` segments (upcoming → Mark → after-Salah), status-chip text, and Stop/Unpin. Ambient sticky countdown still uses `liveActivityEnabled`. Multi-boundary `AlarmManager` flips phases while killed; Expo data corrections use `surface_push_*` + QStash ([`WEB_PUSH.md`](./WEB_PUSH.md)). Requires AndroidX Core ≥1.17 and `POST_PROMOTED_NOTIFICATIONS`. Pre-36 devices keep the Standard chronometer notification.

**Android ongoing countdown:** `lib/ongoing-notification/` + `OngoingSalahNotification.kt`; same preference gates ambient mode; Track session gates promotion.

- **In-place Mark Salah:** in the mark window the primary action broadcasts `MARK_ONGOING` to `OngoingSalahActionReceiver` instead of opening the app; it queues `mark-current-obligatory` (source `ongoing`) and immediately applies the next scheduled after-Salah boundary (or `markedActionLabel` / `markedActionDeepLink` in ambient mode). With App Lock on (untested on device) the action opens `/mark-current` instead, and a stale in-place tap only re-posts the notification.
- **Lock screen:** `VISIBILITY_PUBLIC` (Salah name + time only, never location), so the countdown isn't hidden on a secure lock screen.
- **Theme:** `ProgressStyle` segments and `setColor` use the app accent (`accentColor`); `setColorized` stays off so promotion still qualifies.
- **Live updates setting:** `openPromotedNotificationSettings` opens `Settings.ACTION_MANAGE_APP_PROMOTED_NOTIFICATIONS` on API 36, falling back to app notification settings.

**Audio lock screen / media notification** (`lib/audio-lock-screen.ts`): title = what's playing, artist = reciter (`AudioTrack.lockScreenArtist`) or subtitle, album = "Ayah 3 · 3 of 7" / "3 of 7" / app name — never a duplicate "Now Playing". Qur'an ayah and translation-track labels are localized. Native next/previous stays off (expo-audio routes those only to `AudioPlaylist`; our queue is JS-driven), so queues get ±`PLAYER_SEEK_STEP_SECONDS` skip buttons.

## Siri & Assistant (NF-2.15)

| Intent (App Shortcut, 7 of Apple's 10)                                                                                                                     | Behavior                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Mark my Salah                                                                                                                                              | Background — enqueues `mark-current-obligatory`, no UI          |
| Next Salah ("When is the next Salah in …")                                                                                                                 | Background answer + schedule snippet from the resolved snapshot |
| Salah time (`SalahOption`: "When is Asr in …")                                                                                                             | Background answer + snippet                                     |
| Mark a Salah (parameterized `SalahOption` AppEnum)                                                                                                         | Background — enqueues `mark-prayer` (rejected before its Adhan) |
| Today's progress ("How is my Salah today in …")                                                                                                            | Background answer: logged count + streak                        |
| Qibla direction                                                                                                                                            | Background answer: bearing from the snapshot                    |
| Open a screen (`MunibFeature`: checklist, Qibla, Tasbeeh, Qur'an, Adhkar, Duas, Ramadan, Khatm, Qaza, calendar, events, daily hadith, statistics, Jumu'ah) | Foreground — `OpenFeatureIntent` → `open-route`                 |

Answers are localized from snapshot templates (`strings.voiceNextSalah` / `voiceSalahTime`, filled
natively). The seven legacy `Open…Intent`s stay compiled but `isDiscoverable = false` so saved
Shortcuts keep working.

- iOS: `targets/munib-tracker-intents/_shared/MunibAppIntents.swift` — compiled into **both** the main app target and the `MunibTrackerIntents` App Intents extension (Apple requires the `AppShortcutsProvider` + its intents in the main app target; extension-only intents fail in Shortcuts with "internal error"). Foreground (`openAppWhenRun: true`) intents and the provider are app-only via the `MUNIB_INTENTS_EXTENSION` compile condition (`plugins/withAppIntentsExtensionDefine.cjs`); background mark intents also run in the extension so Siri doesn't launch the app.
- Queue writes post a Darwin notification (`app.munibtracker.commands.changed`) → `MunibExternalCommandsModule` emits `onCommandsAvailable` → a running app instance drains immediately (Siri, widget button, watch marks apply without waiting for the next foreground).
- Android: `plugins/withExternalCommands.cjs` → App Actions (`OPEN_APP_FEATURE` inventory for every shared screen + `GET_THING` → `/search?q=`) + broadcast receivers + launcher shortcut (`android.app.shortcuts` → `@xml/shortcuts` → explicit intent to the non-exported `MarkCurrentShortcutActivity`, which queues `mark-current-obligatory` (source `launcher_shortcut`) and opens the tracker; with App Lock on it opens the `/mark-current` confirm screen instead — untested on device). The App Actions `mark-current` entity stays the `munib-tracker://mark-current` deep link and therefore **confirms**: Assistant can only start exported deep links, which any app or web page can open too. `registry.test.ts` keeps the inventory, the Siri `MunibFeature` routes and the 10-shortcut limit in sync with `INTENT_REGISTRY`.
- **Gemini note (2026):** Google Assistant is being replaced by Gemini on phones; App Actions deep links keep working where Assistant remains, but Gemini doesn't render App Actions widgets. The forward path is Jetpack **AppFunctions** (Android 16+, still experimental) — tracked in [`BACKLOG.md`](./BACKLOG.md), not shipped.
- Android broadcast actions (must match Kotlin + manifest): `app.munibtracker.action.MARK_CURRENT` / `MARK_PRAYER` — the receiver is **not exported** (only the Wear listener and the widget click task, both in-app, send them; App Actions open deep links)
- JS drain: `ExternalCommandProcessor` in root `_layout.tsx` (respects pin lock deferral); Android also emits `onCommandsAvailable` when the shared queue is written (Assistant, Wear, or JS enqueue)
- Help: **Settings → Siri & voice shortcuts** (iOS) / **Google Assistant & voice shortcuts** (Android)

**Play Console (App Actions uploads):** set Privacy policy to `https://munibtracker.app/privacy`, then **Setup → Advanced settings → App Actions → accept Terms of Service**.

**Force-quit limitation:** if the app process is killed, Siri/Assistant/widget/Wear marks still enqueue into `pending_commands_v1` (Apple Watch marks wait in the system `transferUserInfo` queue and are enqueued once the phone app runs); the drain (`ExternalCommandProcessor`) only runs once the app is relaunched or foregrounded, so the visible mark (checklist tick, streak, widget refresh) is delayed until then — the queued command itself is never lost. Surfaced to users in **Settings → Siri & voice shortcuts** (`externalCommands.siriHint` / `assistantHint`).

**Mark my Salah (quick action / deep link):** only completes the _current window_ obligatory Salah (never cascades to the next pending). Icon quick-action cold-start is handled once per launch so remounts cannot re-open `/mark-current` and mark again. Duplicate `mark-current-obligatory` entries in one drain pass are coalesced — only taps whose `enqueuedAt` stamps are within 60 s of each other (unstamped ones as before).

## Apple Watch (NF-2.14)

### Watch / Wear snapshot contract

Both watches read the phone's `widget_snapshot_v1` (`src/lib/appSurfaces/widgets/types.ts`). Fields added for them (all optional on the native side, so older snapshots still decode):

| Field                               | Use                                                                                                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`                              | Phone-local day (`YYYY-MM-DD`) the schedule is for. A snapshot from another day is **stale**: the watch shows `strings.staleData` and offers no marks                                                   |
| `schedule.rows[].atMs`              | Adhan instant (epoch ms, 0 = unknown). The watch re-derives each row's state (done / due / next / later) so it moves on without a phone push                                                            |
| `strings.*` (`watchSurfaceStrings`) | `today`, `overview`, `cancel`, `markConfirm`, `sentToPhone`, `willSync`, `allDone`, `notYet`, `staleData`, `freeCount`, `tapToCount`, `sequenceDone`, `appLocked` — i18n `widgets.watch.*` (24 locales) |
| `appLocked`                         | App Lock is on: no Mark on the watch / tiles, `strings.appLocked` instead; the phone refuses watch marks anyway (MOB-SEC-15, untested on device)                                                        |
| `afterSalahTasbeeh.steps`           | The after-Salah 33 / 33 / 34 sequence (D69) with Arabic + transliteration from the bundled adhkar items (`afterSalahTasbeehSteps`); empty while the corpus loads                                        |

**Marks are explicit (D71):** a watch or Wear mark always sends `mark-prayer` with the prayer id and the snapshot's `date`, never `mark-current-obligatory`. Both transports can deliver late (queued `transferUserInfo`, Data Layer items synced on reconnect), and "current" resolved at delivery time could mark the wrong Salah; the phone accepts a `mark-prayer` for the day it was queued or the day before (last night's Isha) and drops anything older (`invalid_date`) — see "Command timestamps" above. The watch only offers a Salah whose time has begun and isn't logged.

### Companion app

- Target: `targets/munib-tracker-watch/` (`type: "watch"`, watchOS 10+). Pure state rules in `targets/_shared/WatchSalahResolver.swift` (`#if os(watchOS)`), shared with the complications
- Reads `widget_snapshot_v1` from the watch's App Group (same schema as WidgetKit)
- **Vertical pages** (`TabView` `.verticalPage`):
  - **Now** — Hijri date, next Salah with a live countdown inside today's progress ring, a **Mark** button for the Salah whose time is running, all-done / stale / location-denied / never-synced states, "updated … ago" once the data is over an hour old. Re-resolves every minute (`TimelineView`)
  - **Today** — the five rows; a begun-but-unlogged row asks `markConfirm` before marking, later rows are dimmed (`notYet`), logged rows aren't actionable; VoiceOver reads the status
  - **Tasbeeh** — opens the counter (below)
  - **Overview** — streak, Qaza, Ramadan (only in Ramadan), Jumu'ah (only on Friday), Khatm (only with a plan), Qibla bearing
- **Marking:** optimistic tick + success haptic, then `sentToPhone` (reachable) or `willSync`. Sends over WatchConnectivity only (the watch's App Group is on the watch): `sendMessage` when the phone is reachable, falling back to queued `transferUserInfo` when it isn't (or the live send fails). The phone bridge (`MunibExternalCommandsModule`) handles both `didReceiveMessage` variants and `didReceiveUserInfo`, enqueueing into `pending_commands_v1` (it still accepts the legacy `mark-current` message from older watch builds). The local tick clears once a snapshot confirms it, if a snapshot arriving 120 s later still shows it pending, or at the day change
- **Complication taps** open the matching page (`onOpenURL`): `tasbeeh…` → Tasbeeh, `tracker` → Today, stats / Qaza / Ramadan / calendar / Qibla / Friday / Qur'an → Overview, anything else → Now
- Requires paired iPhone with Munib Tracker installed
- `WCSession` activates in the `App` initialiser (before any UI), so a background launch for a phone push still writes the App Group and reloads the complications
- Phone pushes `widget_snapshot_v1` over WatchConnectivity so the face stays fresh: every push updates the latest-wins `updateApplicationContext`; `transferCurrentComplicationUserInfo` (50/day budget) is spent only when the complication-relevant sections (now incl. `date` and `hijriDate`) changed since the last transfer (SHA-256 fingerprint without the minute-ticking countdown fields) and `remainingComplicationUserInfoTransfers > 0` (D64)
- **Tasbeeh (watch-local):** `WatchTasbeehView.swift` — free count (33 / 99 / 100 / unlimited) or the **after-Salah sequence** (Arabic + transliteration, advances phrase to phrase by itself, `sequenceDone` at 100). Tap or Digital Crown counts; haptics on count / phrase done / target / reset; reset asks first. Count, target and mode persist in the watch App Group (`WatchTasbeehStore`) so they survive leaving the screen and feed the Tasbeeh complication. **No ExternalCommand, no WatchConnectivity** — independent of the phone counter.

### Face complications (WidgetKit)

- Target: `targets/munib-tracker-watch-widgets/` (`type: "watch-widget"`) — embedded into the watch app at prebuild
- Same App Group snapshot as phone widgets / Watch app
- Families: **circular**, **corner** (`accessoryCorner` + `widgetLabel` gauge), **inline**, **rectangular** (Smart Stack–eligible)
- Complications:
  | Kind                     | Families                              | Glance                                         |
  | ------------------------ | ------------------------------------- | ---------------------------------------------- |
  | Next Salah               | circular, corner, inline, rectangular | Name, time, live countdown / urgency gauge     |
  | Schedule                 | rectangular, inline                   | Next 2–3 obligatory times + status             |
  | Progress                 | circular, corner, inline, rectangular | Closed ring for fard `n/5`                     |
  | Salah streak             | circular, corner, inline, rectangular | Flame glyph + current streak days              |
  | Qaza                     | circular, corner, inline, rectangular | Remaining debt + today's make-up gauge         |
  | Suhoor & Iftar (Ramadan) | circular, corner, inline, rectangular | Suhoor/iftar times + live countdown gauge      |
  | Islamic date             | circular, inline, rectangular         | Hijri date + weekday (hint once the day turns) |
  | Tasbeeh                  | circular, corner                      | The watch's own count; opens the counter       |
- Timeline: one entry per upcoming Adhan (from `atMs`) plus 60 / 45 / 30 / 15 / 5 min before it and local midnight; Next Salah and Schedule resolve the Salah **for each entry's date**, so the face advances without a phone push. Past midnight on an un-refreshed snapshot, Progress reads `0/5` and the others show `staleData`. Snapshots without `atMs` keep the old boundary schedule
- Always-On: dimmed luminance reduces countdown / location; location uses `privacySensitive`
- Deep links match snapshot section URLs (same as phone widgets): streak → `munib-tracker://statistics`, qaza → `munib-tracker://qaza`, ramadan → `munib-tracker://ramadan`, tasbeeh → `munib-tracker://tasbeeh/free`
- Streak/Qaza read `WidgetSnapshotPayload.streak` / `.qaza` (unaffected by location denial); Ramadan follows the same location-denied + `isRamadan` gating as the phone widget

**Design notes (Apple HIG):** complications show dynamic Salah data on raise-wrist — the companion list is for marking. Prefer WidgetKit over ClockKit (`watchOS 9+`).

## Wear OS (NF-2.14)

The watch module's sources live in `plugins/wear-os/` (real Kotlin / XML files); `plugins/withWearOs.cjs` copies that tree into `android/wear/` on prebuild (deleting the old `src/` first) and adds the launcher-icon layers from `assets/images/`. Edit `plugins/wear-os/`, never the copy. `withWearOs.test.js` guards the threading / Data Layer contracts.

- **Snapshot in:** the phone pushes `widget_snapshot_v1` as DataItem `/munib/widget_snapshot` (`pushWearSnapshot` in `munib-external-commands`). `WearSnapshotListenerService` wakes on `DATA_CHANGED` for that path and refreshes every tile and complication at once (`WearRefresh`); `WearSnapshot.kt` parses it and resolves each row's state from `atMs` (same rules as the Apple Watch, see the contract above)
- **Marks out (D71):** one DataItem per mark at `/munib/mark/<uuid>` (`type=mark-prayer`, `prayerId`, `date`, `source=wear`, urgent). The Data Layer syncs it whenever the phone reconnects, so a mark made with the phone out of reach is never dropped. Phone `MunibWearListenerService` (`DATA_CHANGED` + `pathPrefix /munib/mark/`) broadcasts `MARK_PRAYER` to `ExternalCommandReceiver` and deletes the item; it still accepts the legacy `/munib/mark_current` message from older watch builds. Optimistic state lives in `WearMarks` (per day; cleared by a snapshot showing the Salah completed or by the day change)
- **Threading:** tiles and complications build on `WearDataLayer.executor` (`onTileRequest` runs on the main thread, where `Tasks.await` throws) with 3 s Data Layer timeouts
- **App** (`MainActivity`, launcher): Hijri date, next Salah with countdown inside today's progress ring, a Mark button for the Salah whose time is running, the Today rows (a begun, unlogged row asks "Mark as prayed?" on first tap and marks on the second; later rows can't be marked), mark outcome (`sentToPhone` / `willSync`), and the Tasbeeh entry. No-data states tell apart _phone not connected_, _phone app not installed_ (via `CapabilityClient`: the phone module declares `munib_phone_app` in `res/values/wear.xml`) and _not synced yet_; the tasbeeh always works without the phone
- **Tasbeeh** (`TasbeehActivity`): tap anywhere or turn the crown / rotating bezel (`SOURCE_ROTARY_ENCODER`) to count, haptic tick per count and a stronger pattern at the target; free count (33 / 99 / 100 / ∞) or the after-Salah sequence from the snapshot (Arabic + transliteration, advances by itself, `sequenceDone`). State in `munib_wear_tasbeeh` SharedPreferences, shared with the Tasbeeh tile. Never talks to the phone
- **Tiles** (each re-requested every 15 min, and with a timeline entry at every upcoming Adhan so they move on offline):
  | Tile       | Service                       | Shows                                                                                          |
  | ---------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
  | Next Salah | `MunibWearTileService`        | Progress ring, Hijri date, the due Salah + **Mark** chip (else the next Salah), next-up footer |
  | Today      | `MunibWearTodayTileService`   | The five Salah with times and status, Mark chip for the current one                            |
  | Tasbeeh    | `MunibWearTasbeehTileService` | Count ring; tap counts, target chip cycles 33 / 99 / 100 / ∞, a button opens the full counter  |
- **Complications:** `NextSalahComplicationService` (SHORT_TEXT / LONG_TEXT) and `ProgressComplicationService` (RANGED_VALUE ring `n/5`, SHORT_TEXT); both open the app; 15-min update period plus refresh on every snapshot
- **Quality checklist (Play):** `com.google.android.wearable.standalone=false` (Salah data needs the phone), `uses-feature android.hardware.type.watch`, launcher icon + label, `Theme.DeviceDefault` black canvas (swipe-to-dismiss on), 48 dp minimum tap targets (`clickable()`), ≥ 12 sp essential text, round-screen insets (`roundSafePadding`). Static labels (tile / complication names in the pickers) are Android resources in en / ar / ur only — other locales fall back to English there; everything else comes from snapshot strings
- **Debug:** `src/debug/.../DebugSnapshotReceiver` pushes a sample snapshot without a phone (`adb shell am broadcast -n app.munibtracker/expo.modules.munibwear.DebugSnapshotReceiver`) for emulator QA and tile-preview captures. Tile previews (`res/drawable-nodpi/tile_preview*.png`, 400×400, WO-V10) are real captures made this way — re-capture them when a tile layout changes (`withWearOs.test.js` rejects placeholder shapes)
- Requires Google Play Services + paired watch for Salah data
- **Application ID:** the Wear app uses the phone's `app.munibtracker` (namespace `app.munibtracker.wear`) and the same signing key — the Wearable Data Layer only connects apps that share both. (Before Expo SDK 58 it generated `app.munibtracker.wear`, which could never reach the phone.) Version code: the shared `EXPO_ANDROID_VERSION_CODE` in `apps/app/.env` (one counter for phone, TV and Wear — bump it before every Play upload).
- **Release:** `pnpm release:app:wear` (Gradle `:wear:bundleRelease`, phone prebuild) → `pnpm release:app:wear:upload` (Play `wear:internal` track). Enable the Wear OS form factor in Play Console first. Play listing text must name the tiles and complications (WO-G2) — paragraph in [`ANDROID_APP_COPY.md`](./ANDROID_APP_COPY.md).

## Salah focus lock (NF-3.13)

Blocks the apps the user chose during a window around each Salah until they mark it prayed or the window ends (D4). Settings: **Devices & integrations › Salah focus** (`devices.focusLock`, opens `/focus-lock`); the shield's confirm alert is **Reminders › Salah & adhan** (`notifications.salah.focusLockConfirm` → `notificationPrefs.focusLock`).

| Layer                 | Path                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Pure planner + rules  | `src/lib/focus-lock/` — `plan.ts` (windows, skips, merges), `state.ts` (unlock rules), `allowlist.ts`, `prefs.ts`        |
| Store glue            | `src/lib/focus-lock/controller.ts`, `inputs.ts` (adhan from `prayer-times.ts`, iqamah from `lib/masjid`)                 |
| JS ↔ native contract  | `src/lib/focus-lock/native.ts` (`requireOptionalNativeModule("MunibFocusLock")`, soft no-op elsewhere)                   |
| Host + UI             | `components/focus-lock/focus-lock-host.tsx` (root layout), soft prompt, tracker chip; routes `app/focus-lock/*`          |
| Native module         | `modules/munib-focus-lock/` — `ios/` (FamilyControls, DeviceActivity, BGAppRefreshTask) + `android/` (Kotlin)            |
| iOS extensions        | `targets/munib-tracker-focus-monitor` / `-shield` / `-action` (DeviceActivityMonitor, ShieldConfiguration, ShieldAction) |
| Config plugin         | `modules/munib-focus-lock/app.plugin.js` (entitlement, App Group, BGTask id; Android permissions + launcher `<queries>`) |
| Device-local JS state | `DB_KEYS.focusLockDevice` (`deviceLocal`): setup done, app count, ended windows, emergency-unlock log                    |

**D17 build flag.** Apple granted the Family Controls **Distribution** entitlement on 2026-11-24, so the iOS hard block is compiled in **by default**. Setting `EXPO_PUBLIC_FOCUS_LOCK_HARD_IOS=0` builds the soft-prompt fallback: then `app.config.js` excludes `targets/munib-tracker-focus-*` from `@bacons/apple-targets` (`match: "!(munib-tracker-focus-*)"`), the plugin adds no entitlement, the JS never loads the module, and iOS ships the soft in-app prompt. Android always ships the hard block. Web, TV and visionOS get the soft prompt only (TV: hidden; the module is in `TV_EXCLUDED_PACKAGES`).

**iOS flow.** `requestAuthorization(for: .individual)` → `FamilyActivityPicker` (selection stored encoded in the App Group, never synced) → `setPlan` writes the plan JSON to the App Group and calls `DeviceActivityCenter.startMonitoring` once per window (≤ 12, two days). Windows shorter than DeviceActivity's 15-minute minimum are scheduled padded with `warningTime` = padding, so `intervalWillEndWarning` marks the real end. The monitor applies `ManagedSettingsStore(named: "munib.focus").shield` at `intervalDidStart` and clears it at the end (unless another window is running). The shield's primary button posts a local "Tap to confirm your Salah" notification (`data.route = /mark-current`) because a shield can't open the app; gentle mode also lifts the shield on that one tap (D39: Apple's shield has no press-and-hold, so iOS doesn't use the 10 s hold). The secondary button is the counted emergency unlock. A `BGAppRefreshTask` (`app.munibtracker.focuslock.refresh`) re-arms from the cached plan.

**Android flow.** `setExactAndAllowWhileIdle` alarms at each window start/end → `FocusLockReceiver` → `FocusLockService` (foreground, `specialUse`, low-priority ongoing notification) polls `UsageStatsManager.queryEvents` for `ACTIVITY_RESUMED` every 750 ms (the first poll of a window looks back 6 h so an app already open at the window start is covered; later polls read only new events) → full-screen `TYPE_APPLICATION_OVERLAY` over a blocked app ("I've prayed" deep link, 10 s hold in gentle mode, emergency unlock). Never blocked: our app, default dialer / SMS / launcher, Settings, telephony and emergency packages (`FocusLockAllowlist.kt` = `allowlist.ts`). `BOOT_COMPLETED`, package replace, time / timezone and exact-alarm permission changes re-arm from the plan cached in SharedPreferences. No Accessibility API, no `QUERY_ALL_PACKAGES`.

**"I've prayed" (untested on device).** With App Lock off, the tap queues `mark-current-obligatory` (source `focus_lock`, stamped `enqueuedAt`) on the private command queue and then opens the tracker, where the drain applies the mark and ends the window. There's no URL and no confirm screen. iOS: the shield action extension (App Group entitlement) calls `ExternalCommandQueue.appendCommandJson`, and its notification routes to `/tracker`. Android: the in-process overlay sends the package-scoped `MARK_CURRENT` broadcast to the non-exported `ExternalCommandReceiver`, then opens `munib-tracker://tracker`. With App Lock on, nothing is queued: the notification (iOS) or the overlay (Android) opens `confirmUrl` (`/mark-current`), so the PIN comes first and then the confirm tap. The shield's strict / gentle unlock behaviour is unchanged.

**Marking the Salah anywhere** (tracker, widget, Siri, Watch → tracker store) ends the running window: the host calls `endWindowNow(id)`. Excused periods (`activeExcusedReason` + `pauseWhileExcused`) and quiet dates plan no windows. **Weekdays only** skips the user's own weekend days (D37, `schedule.weekendDays`, 0 = Sunday … 6 = Saturday); unset, they default from the region (`lib/focus-lock/weekend.ts`: stored country, else the location's / device's timezone — e.g. Friday + Saturday in Saudi Arabia, Friday in Iran, Saturday + Sunday elsewhere). On Fridays the **Jumu'ah window** replaces Dhuhr with its own length (D38, `jumuahDurationMin`, default 60, 5–120) from the home masjid's Jumu'ah time when known, else the Dhuhr adhan. Both are resolved in JS: the native side only receives concrete windows, so its payload is unchanged. Emergency unlocks are logged on the device only and shown as a neutral weekly count.

### Focus lock — verify before release (real devices / Mac)

| Area                | Check                                                                                                                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mac build (flag on) | `pnpm cleanbuild:app:ios` generates the three targets; app + module + extensions compile and sign with the Family Controls (Distribution) entitlement; `EXPO_PUBLIC_FOCUS_LOCK_HARD_IOS=0` builds with no FamilyControls entitlement                       |
| iOS authorization   | Screen Time prompt; denied / revoked in Settings → JS reports `denied`; picker presents, Done saves, count matches                                                                                                                                         |
| DeviceActivity      | Shield appears at window start with the app closed; 20-min window clears at the real end (padded schedule + `warningTime`); 1-min test window; ≤ 12 schedules accepted (find the real monitored-activity limit); DST day; reboot                           |
| Shield UI / actions | Title/body/colours from the plan in light + dark + RTL locales; "I've prayed" posts the confirm notification and tapping it marks via `/mark-current`; gentle unlock lifts the shield on one tap (D39); emergency count decrements and resets the next day |
| Background refresh  | `BGAppRefreshTask` registers (no launch crash when the plist id is absent) and re-arms after a few days without opening the app                                                                                                                            |
| Android permissions | Usage access, overlay, exact alarm, notifications, battery screens open on Android 10–16; status refreshes on return                                                                                                                                       |
| Android service     | Exact alarm starts the specialUse FGS from the background on Android 12–16 (FGS-start exemption); overlay shows over a blocked app within ~1 s and hides on Home/our app; stops at window end; Doze; reboot re-arms                                        |
| OEM battery killers | Xiaomi (MIUI/HyperOS), Samsung (One UI), Huawei/Honor: windows still start after hours idle once unrestricted; note any OEM autostart toggle needed                                                                                                        |
| Never-block         | Phone, SMS, emergency dialer, default launcher, Settings and Munib Tracker are never covered (incl. third-party default dialer / SMS)                                                                                                                      |
| Mark anywhere       | Marking from the tracker, widget, Siri / App Intent, Watch and Wear ends the active window on both platforms                                                                                                                                               |
| Soft prompt         | Web + iOS (flag off): prompt shows during a window, "Not now" hides it for that window, marking ends it                                                                                                                                                    |

## Nearby join (NF-3.25)

Circle invites between phones standing next to each other, over Bluetooth LE (D41–D44; backend
and flow in [`CIRCLES.md`](./CIRCLES.md#nearby-join-nf-325-d41d44)). Phone builds only: the module
is excluded from TV autolinking (`plugins/tvExcludedPackages.cjs`) and its config plugin is in
`phoneOnlyPlugins`; on web, TV, Expo Go or a phone without BLE `isNearbyAvailable()` is false and
the UI shows only "Code & QR".

| Piece                | Where                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Native module        | `modules/munib-nearby/` — `ios/MunibNearbyModule.swift` (CoreBluetooth), `android/…/NearbyRadio.kt` |
| Config plugin        | `modules/munib-nearby/app.plugin.js` (+ snapshot test `app.plugin.test.js`)                         |
| JS ↔ native contract | `src/lib/nearby/native.ts` (`requireOptionalNativeModule("MunibNearby")`, no-op elsewhere)          |
| Permissions          | `src/lib/nearby/permissions.ts` (in-app rationale first, then the OS prompt)                        |
| Flows                | `src/lib/nearby/machine.ts` (pure reducers), `use-nearby-host.ts`, `use-nearby-join.ts`             |
| UI                   | `src/components/circles/nearby/` (host panel, join sheet, match code, "Code & QR" / "Nearby" tabs)  |

**Payload.** One 128-bit service UUID = app prefix `9a3c5e71-2b84-4f06` (bytes 0–7) + the opaque
8-byte nearby-session id (bytes 8–15). With the flags that is 21 of the 31 legacy advertising bytes,
so it fits the primary packet on both platforms and doesn't depend on scan responses, a local name
(Android can't set one per advert) or service data (iOS can't advertise it). Nothing personal is
advertised; the id expires with the 10-minute session.

**iOS (CoreBluetooth).** `CBPeripheralManager.startAdvertising([CBAdvertisementDataServiceUUIDsKey:
[uuid]])` — no local name, no GATT service, no connections. `CBCentralManager.scanForPeripherals(
withServices: nil, AllowDuplicates: true)` while the Join sheet is open: the session id lives in
the UUID, so a fixed-UUID filter isn't possible; scanning with `nil` is allowed in the foreground
only, and duplicates let the list drop phones that walked away (events throttled to 1 per beacon
per second). Managers are created lazily so the system prompt appears only after the rationale
(`CBManager.authorization` is read without creating one). `NSBluetoothAlwaysUsageDescription` only;
**no `bluetooth-central` / `bluetooth-peripheral` background modes** — `UIApplication.
didEnterBackgroundNotification` stops both roles (Apple: foreground-only apps stop advertising and
scanning in the background anyway). Lifecycle uses the SDK 58 `didCreate` / `willDestroy` overrides.

**Android.** `BluetoothLeAdvertiser`: `ADVERTISE_MODE_BALANCED`, `TX_POWER_MEDIUM` (room scale),
non-connectable, no device name / TX power, `setTimeout(0)` with our own 10-minute timer (the
platform caps the built-in timeout at 3 minutes); needs `isMultipleAdvertisementSupported`.
`BluetoothLeScanner`: `SCAN_MODE_LOW_LATENCY` (foreground, short, user-initiated), legacy adverts,
`ScanFilter` on the service UUID **with a prefix mask** (hardware-offloaded where supported; the
callback re-checks the prefix). Permissions: Android 12+ `BLUETOOTH_SCAN`
(`usesPermissionFlags="neverForLocation"`) and `BLUETOOTH_ADVERTISE`; Android ≤ 11 legacy
`BLUETOOTH` / `BLUETOOTH_ADMIN` (`maxSdkVersion=30`) and, to scan, `ACCESS_FINE_LOCATION` with location
services on. That BLE scan is the app's only use of precise location (Play declaration: "Nearby
devices"), so the plugin rewrites expo-location's fine-location entry to `maxSdkVersion=30` +
`tools:node="replace"`. Android 12+ installs hold approximate location only
(`ACCESS_COARSE_LOCATION`), which is all Salah times, qibla and the miqat check need. `<uses-feature android.hardware.bluetooth_le required="false">` keeps the app installable without
BLE. No `BLUETOOTH_CONNECT`: the Bluetooth-off state links to the system Bluetooth settings rather
than the enable-request intent. A `ACTION_STATE_CHANGED` receiver and `OnActivityEntersBackground`
stop both roles.

**When it runs.** Advertising: only between **Make visible** and Stop / leaving the screen (blur or
unmount) / app background / Bluetooth off / 10 minutes — and the server session ends at the same
moment. Scanning: only while the Join nearby sheet is open and the app is in the foreground (resumes
when the user returns), stopping once a request is sent, and after 10 minutes at most.

### Nearby join — verify on real devices

Simulators and emulators can't advertise or scan BLE; everything below needs two (or three) real
phones and a dev / production build (`pnpm prebuild:app:ios|android` — new native module).

| Area                    | Check                                                                                                                                                                                                                                                                         |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discovery matrix        | iOS host → iOS joiner, iOS → Android, Android → iOS, Android → Android: the circle appears within ~2–5 s at 0.5–3 m; it disappears ≤ 10 s after the host taps Stop or leaves the screen                                                                                       |
| Android versions / OEMs | Android 8–11 (location permission + location services on), 12–16 (`BLUETOOTH_SCAN` with `neverForLocation` still returns our adverts), at least one Samsung, Xiaomi and Pixel; a phone without peripheral mode shows "Nearby isn't available" for the host but can still join |
| Scan filter             | On chipsets that ignore the UUID mask, results still arrive (software prefix check) and unrelated beacons never show                                                                                                                                                          |
| Permissions — iOS       | Rationale shows before the system prompt; Allow → advertising starts; Don't Allow → "Bluetooth is off for Munib Tracker" + Open Settings; toggling Bluetooth for the app in Settings and returning works; usage string reads correctly                                        |
| Permissions — Android   | "Nearby devices" prompt on 12+; deny once → "permission needed" + Try again re-prompts; "Don't ask again" → Open Settings; Android ≤ 11 location prompt + "Location services are off" → Location settings                                                                     |
| Bluetooth off / on      | Off before starting → blocked state (Control Center hint on iOS, Bluetooth settings on Android); turning it off mid-session stops advertising / scanning with the matching message; on again + Try again recovers                                                             |
| Background              | Host: Home / app switcher stops advertising within a second and ends the session (joiner sees it vanish; a pending request reads "ended"); joiner: scanning pauses and resumes on return; no Bluetooth activity in the background (iOS Settings › Privacy shows no use)       |
| Timeout                 | Host stops after 10 min ("Stopped after 10 minutes to save battery"); joiner scan stops after 10 min ("Search again")                                                                                                                                                         |
| Match code + approval   | Both screens show the same 4 digits; a second host nearby shows different digits; "They don't match" returns to the list; Accept joins (member list updates, joiner lands on the circle); Decline shows "declined"; nothing joins without Accept                              |
| Scope / roles           | Group khatm (guest joiner allowed), family adult member, family parent (owner only, single-use — second Accept fails), partner (cap 5 enforced on Accept), child-device link (child phone without account → kids shell, parent revoke still works)                            |
| Battery                 | 10 min advertising and 10 min scanning each cost < ~1 % battery on a mid-range phone; no wake locks left after Stop (Android `dumpsys bluetooth_manager` shows no active advertiser / scanner)                                                                                |
| Accessibility / RTL     | VoiceOver / TalkBack read the digits one by one ("Match code 0 4 7 2"), request rows and buttons; Arabic / Urdu layout mirrors except the digits (always left-to-right); Dynamic Type / font scale up to 200 % keeps buttons usable                                           |
| Web / TV                | Web, PWA, Apple TV and Android TV show only Code & QR (no Nearby tab, no Join nearby button); TV prebuild contains no Bluetooth permission or usage string                                                                                                                    |

## Seasonal app icons (NF-2.23b)

The launcher icon follows the Islamic calendar: **Ramadan** (1–20 Ramadan), **Last ten nights**
(21–30), **Eid al-Fitr** (1–3 Shawwal), **Dhul-Hijjah** (1–9, incl. Arafah), **Eid al-Adha**
(10–13), the **Islamic New Year** (1–8 Muharram) and **Ashura** (9–10 Muharram — a sober icon for
the Sunnah fast days). Windows are coarser than the home seasonal banners (`lib/seasonal-themes.ts`)
on purpose: iOS confirms every change with a system alert, so one-day banner seasons (Arafah, the
27th night) stay inside their surrounding icon season. Mawlid and Isra' have no icon (D75). "Today" is the same Hijri date as the home hero (sighting location / Umm al-Qura +
manual corrections).

| Piece                      | Where                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Art (generated, committed) | `apps/app/assets/images/app-icons/<id>/` ← `python apps/app/scripts/generate-seasonal-icons.py [--sheet out.png]` — the official mark (`munib-logo.png`) with a seasonal colour grade + vector motifs, built through the same pipeline as the primary icon                                                                                                                                                              |
| Native module              | `modules/munib-app-icon` (phone only, TV-excluded): iOS `setAlternateIconName`; Android activity-alias swap deferred until the app is in the background                                                                                                                                                                                                                                                                 |
| Config plugin              | `modules/munib-app-icon/app.plugin.js` — iOS `AppIcon-<id>.appiconset` + `ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES` on the app target only; Android `.AppIconDefault` + `.AppIcon<Id>` launcher aliases (MAIN/LAUNCHER and `android.app.shortcuts` move off `.MainActivity`, deep-link filters stay), adaptive icons with monochrome layer. Registered **first** in `app.config.js` so its manifest pass runs last |
| JS                         | `src/lib/app-icon/` (seasons, bridge, `syncAppIcon`), `components/app-icon/app-icon-host.tsx` (root; syncs after the stores hydrate and on each foreground), Settings › Appearance › App icon (`appearance.appIcon`, device scope)                                                                                                                                                                                      |

**Defaults (D75):** iOS `seasonal` (automatic). Android `classic`, plus a one-time home card per
season ("Seasonal app icon: Ramadan" → _Use seasonal icons_ / _Not now_,
`components/app-icon/app-icon-offer-card.tsx`; answered seasons in `device.appIconOffersSeen` as
`<icon>:<hijriYear>`). The card never shows once the user picked anything in Settings. Users can
also keep one seasonal icon all year. Web and TV keep the single brand icon.

To add an icon: add a variant in `generate-seasonal-icons.py` and re-run it, then add the id to
`ALTERNATE_ICONS` (plugin), `APP_ICON_IDS` / `APP_ICON_SEASONS` (`lib/app-icon/icons.ts`) and
`APP_ICON_PREVIEWS` (`components/app-icon/app-icon-previews.ts`); `icons.test.ts` checks they agree. New native resources need a prebuild.

### Seasonal app icons — verify on real devices

| Area             | Check                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iOS              | Fresh build lists all six sets in the app's `Info.plist` (`CFBundleAlternateIcons`); picking an icon swaps it with the system alert; Seasonal on a date inside a window switches once (no alert on later launches); outside the window returns to the primary icon; Settings › Notifications and Spotlight show the new icon |
| Android — update | Upgrading an install from a build without aliases keeps the home-screen icon working on Pixel (Launcher3), Samsung One UI, Xiaomi HyperOS (launcher entry moved from `.MainActivity` to `.AppIconDefault`)                                                                                                                   |
| Android — offer  | During a season on a fresh install: the home card shows once; _Use seasonal icons_ → toast, icon swaps after Home; _Not now_ hides it until the next season; no card after any Settings choice                                                                                                                               |
| Android — switch | Pick an icon → nothing changes while the app is open; press Home → icon changes within ~1 s; home-screen shortcut kept (or note which launchers drop it); app shortcuts (long-press) and App Actions still work; deep links / OAuth return / widgets still open the app; themed icons (Android 13+) use the monochrome layer |
| TV / web         | Apple TV and Android TV builds contain no alternate icons and no aliases; the setting is hidden on web, TV and Expo Go                                                                                                                                                                                                       |

## iOS scene life cycle (Expo SDK 58)

Expo SDK 58 builds against the iOS 27 SDK, which requires the UIKit scene life cycle. Prebuild generates `SceneDelegate.swift` (`ExpoAppSceneDelegate`) and `UIApplicationSceneManifest`; Expo forwards URL opens, user activities (universal links, Handoff), quick actions and foreground/background events to `ExpoAppDelegate` subscribers.

- **Quick actions:** `expo-quick-actions@6.0.2` only read cold-start shortcuts from `launchOptions`, which is empty under scenes. `patches/expo-quick-actions@6.0.2.patch` also records a shortcut forwarded through `performActionFor` before JS reads the `initial` constant, so cold-start shortcuts still route.
- **Local modules** don't touch `AppDelegate`, `UIScreen.main` or `keyWindow`; external commands travel through the App Group queue + Darwin notification, so they are unaffected.
- **Lifecycle hooks:** local Swift modules use the `didCreate` / `willDestroy` / `didStartListening(event:)` / `didStopListening(event:)` overrides (the `OnCreate` / `OnStartObserving`… DSL components are deprecated in SDK 58).
- **QA:** cold and warm start from every widget family, the Live Activity / Dynamic Island, each App Intent, quick actions, universal links and OAuth redirects — each must arrive exactly once.

## Build requirements

All native surfaces require an **EAS dev/production build** — not Expo Go or web.

```bash
pnpm install
pnpm --filter app prebuild
pnpm --filter app ios   # or android
```

Set `EXPO_APPLE_TEAM_ID` for iOS extensions. App Group: `group.app.munibtracker.widgets`.

**Privacy manifests (D54).** The app's `PrivacyInfo.xcprivacy` comes from `ios.privacyManifests` in
`app.config.js` (merged by prebuild into the template's RN/Expo entries): UserDefaults `CA92.1`
(own defaults) + `1C8F.1` (App Group); tvOS declares `CA92.1` only. Every extension folder under
`targets/` carries its own `PrivacyInfo.xcprivacy` (UserDefaults `1C8F.1`, no tracking, no
collected data). `@bacons/apple-targets` links each target folder as a synchronized group, so the
file lands in that extension's bundle. Keep it out of `targets/_shared`, which is also linked into
the main app. A new target that reads the App Group needs a copy; one that calls another
required-reason API (file timestamps, boot time, disk space) needs that category added.

**SecureStore backup (D53).** `plugins/withBackupRules.cjs` owns the backup rules (expo-secure-store's are
off): Android cloud backup and device transfer exclude the `SecureStore` and `munib_external_commands`
prefs and include the AsyncStorage database (worship data), not `files/` caches; iOS keeps every secret in
`WHEN_UNLOCKED_THIS_DEVICE_ONLY` Keychain items and backs up AsyncStorage (`RCTAsyncStorageExcludeFromBackup = false`).
It edits the manifest and Info.plist, so it needs a clean prebuild (untested on device).
Amended 2026-11-30 (owner: "include ordinary worship data, but NOT private data"): the D46 private
stores and the local vault material are encrypted at rest with the device key
(`src/lib/storage/device-key.ts`, SecureStore `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`; a non-extractable
IndexedDB key on web) by `src/db/device-seal.ts`. A backup restored onto another device reads them as
empty and the start-up pass discards them; vault sync restores them after unlock. Store list and
behaviour: [`DATA_INVENTORY.md` § 2a](./DATA_INVENTORY.md#2a-os-backups-and-the-device-key-d53--d46-2026-11-30).

## Manual QA matrix

| Surface                         | Check                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Widgets                         | Next prayer correct; tap opens app; location-denied CTA                                                                                                                                                                                                                                                                                                                                                              |
| Time-aware widgets              | With the app closed: after an Adhan Next Salah moves on and Schedule's "Next" moves; after midnight Schedule shows tomorrow's times and Progress 0/5; Android redraws within ~1 min of the Adhan (exact alarms granted) or within Doze windows                                                                                                                                                                       |
| Widget Mark                     | Mark shows only once the running Salah's time has begun, names it, marks without opening the app, and every widget shows it done immediately                                                                                                                                                                                                                                                                         |
| Adhkar / Islamic events widgets | Adhkar switches morning → after Salah → evening on its own; events show "in N days" only on the sync day, else the date                                                                                                                                                                                                                                                                                              |
| Controls (iOS 18+)              | Mark Salah + Open (each `MunibFeature`) in Control Center, Lock Screen and Action button                                                                                                                                                                                                                                                                                                                             |
| Siri answers                    | "When is the next Salah / Asr", "How is my Salah today", "Which way is the Qibla" answer without opening the app, localized                                                                                                                                                                                                                                                                                          |
| Tasbeeh glance widget           | Shows today's most recently updated counter; blank state opens `/tasbeeh/free` when nothing logged today                                                                                                                                                                                                                                                                                                             |
| Jumu'ah widget                  | Checklist progress on Friday; day countdown other days; tap opens `/friday`                                                                                                                                                                                                                                                                                                                                          |
| Live Activity                   | Phase UI (upcoming / Mark / after-Salah); Prepare or adhkar deep link; **Mark Salah button marks without opening the app (app killed + suspended) and flips to after-Salah at once**; five-dot row; stale caption; Watch Smart Stack + CarPlay small layout; Always-On; toggle off ends activity; closed-app phase changes via ActivityKit push when configured ([`LIVE_ACTIVITY_PUSH.md`](./LIVE_ACTIVITY_PUSH.md)) |
| Live Activity discovery banner  | Shows once when supported + toggle off; Turn on enables + dismisses; X dismisses without enabling; never reappears after either                                                                                                                                                                                                                                                                                      |
| Android ongoing / Live Update   | Ambient sticky when toggle on; Track this Salah promotes ProgressStyle + chip on API 36+; multi-boundary alarms; Stop/Unpin persists dismissal; Expo surface-push correction                                                                                                                                                                                                                                         |
| Web Push phases                 | Track this Salah schedules ~48h replaceable phase notifications via VAPID + QStash ([`WEB_PUSH.md`](./WEB_PUSH.md))                                                                                                                                                                                                                                                                                                  |
| Device QA (Android Live Update) | API 24–35 sticky fallback; API 36 ProgressStyle; API 36.1 chip/lock; notifications/promoted disabled; process killed; offline boundaries; Expo Push delayed; at least one Samsung OEM                                                                                                                                                                                                                                |
| Device QA (Web Push)            | Closed-browser Chromium / Firefox / macOS Safari / Android Chrome / installed iOS PWA 16.4+                                                                                                                                                                                                                                                                                                                          |
| Prayer-time notification        | Mark prayed + Snooze (10 min) on fard prayer-time reminders only                                                                                                                                                                                                                                                                                                                                                     |
| Icon shortcuts                  | Long-press opens route from killed state                                                                                                                                                                                                                                                                                                                                                                             |
| Siri mark                       | Background mark without UI; excused day dialog; pin lock defer; with App Lock on: no mark, "locked" answer                                                                                                                                                                                                                                                                                                           |
| App Lock (untested natives)     | Checklist in [Untested native changes](#untested-native-changes--device-qa-before-release): Android FLAG_SECURE, `enqueuedAt`, App Lock gating of Siri / widgets / Live Activity / ongoing notification                                                                                                                                                                                                              |
| Assistant mark                  | Background enqueue on Android                                                                                                                                                                                                                                                                                                                                                                                        |
| Apple Watch                     | Schedule from snapshot; row tap marks on phone; face complications show next/progress                                                                                                                                                                                                                                                                                                                                |
| Watch Tasbeeh                   | Tap, Digital Crown and Double Tap (watchOS 11) count; haptics on count / phrase / target / reset; count survives leaving the screen; after-Salah sequence; no phone interaction                                                                                                                                                                                                                                      |
| Watch face edit                 | Next Salah / Schedule / Progress / Salah streak / Qaza / Suhoor & Iftar appear in complication picker for circular, corner, inline, rectangular                                                                                                                                                                                                                                                                      |
| Wear tiles                      | Next Salah / Today tiles show the snapshot, flip to the next Salah at each Adhan offline; Mark chip only for a begun, unlogged Salah; mark with the phone off arrives after reconnect                                                                                                                                                                                                                                |
| Wear tasbeeh                    | Tile counts locally and cycles the target; full counter counts by tap and rotary bezel / crown with haptics; after-Salah sequence advances by itself; works with no phone                                                                                                                                                                                                                                            |

## Untested native changes — device QA before release

**Status: UNTESTED on device.** The Swift and Kotlin behind App Lock gating, `enqueuedAt` stamping,
the one-tap `/mark-current` replacements and the D79 "Estimated" rendering (section 6) was written on Windows with no Xcode, Gradle build, emulator
or prebuild (owner-approved, 2026-11-30). None of it has been compiled. The JS side is covered by Jest
and `tsc`, and `modules/munib-external-commands/native-contract.test.js` reads the Swift and Kotlin
sources to check cross-language contracts (shared keys, every mark path gated, `FLAG_SECURE` on the UI
thread). It cannot catch a compile error or a runtime fault. Each native edit carries an "UNTESTED ON
DEVICE" comment.

Before the next native release, on a Mac and an Android toolchain:

1. `pnpm cleanbuild:app:ios` and `pnpm cleanbuild:app:android`; build the app and every extension
   (widgets, App Intents, Watch, Watch widgets) and the `:wear` module.
2. Work through the checklists below on real devices or simulators.
3. `pnpm prebuild:app:tv` (and build tvOS + Leanback) to confirm TV is unaffected. The TV permission
   removals (`SYSTEM_ALERT_WINDOW`, legacy storage) take effect only at this prebuild: confirm them in
   the built Leanback manifest.
4. Remove the "UNTESTED ON DEVICE" comments in the touched native files and delete this section.

### 1. Android `FLAG_SECURE` while App Lock is on

`setSecureWindow` (Kotlin `AsyncFunction` on `Queues.MAIN` in `MunibExternalCommandsModule.kt`) adds
`FLAG_SECURE` to the current activity window when App Lock is on (enabled and a PIN stored). Recents
shows a blank thumbnail; screenshots and recording are blocked. It is cleared when App Lock turns
off and re-applied on every foreground, because an activity recreated in the background starts with a
fresh window. No-op on iOS, web and TV. JS: `nativeSetSecureWindow` (`lib/external-commands/native-bridge.ts`),
`features/pin-lock/lib/app-lock-native.ts`, `components/app-lock-native-sync.tsx`. The JS privacy cover
is unchanged. Decided: every screenshot is blocked while App Lock is on (sharing a Qur'an page, bug
reports, Assistant screen context and casting all see black).

**Android phone** (API 26, 30, 34, 36; at least one Samsung):

1. Build installs and launches; logcat shows no `NoSuchMethodError` or module-registration errors for
   `MunibExternalCommands`.
2. App Lock off: recents shows the app; screenshots work.
3. Turn App Lock on (Settings › App lock › set a PIN) without restarting: recents thumbnail blank;
   screenshot blocked with the system message; screen recording black.
4. Kill the app, cold start with App Lock on: blocked again, before and after the PIN.
5. Turn App Lock off: screenshots work again at once.
6. With App Lock on, open a React Native `Modal` (bottom sheet, confirm dialog) and screenshot. Record
   whether the dialog window is captured (see risks).
7. With App Lock on, rotate, switch dark/light, change font size, split-screen; screenshot after each.
8. "Don't keep activities" on: background, return, screenshot.
9. Reset app data, and sign out with App Lock on: App Lock turns off, screenshots work.

iPhone: nothing changes (the JS privacy cover still hides the app-switcher snapshot). TV: `EXPO_TV=1`
prebuild unaffected (the module is in `TV_EXCLUDED_PACKAGES`).

**Risks**

- Not compiled. `appContext.currentActivity?.window` and `.runOnQueue(Queues.MAIN)` follow the patterns
  in `munib-tv-home` and `munib-nearby` but are unbuilt against this expo-modules-core.
- `FLAG_SECURE` covers the activity window only. React Native modals and dialogs are separate
  windows, so their contents may appear in screenshots; the privacy cover does not sit above an open
  native modal either (and flashes behind system alerts on iOS).
- If a configuration change recreates the activity without an `AppState` change, the flag is lost
  until the next background → foreground (Expo's `configChanges` usually prevents recreation).
- If no activity is attached yet when the PIN state hydrates, the first call returns false; the flag
  applies at the next foreground.

### 2. `enqueuedAt` on external commands

Both native queues stamp every command with `enqueuedAt` (epoch ms) unless it already has one:
`ExternalCommandQueue.swift` (`stampedWithEnqueuedAt`, also compiled into the Watch targets via
`targets/_shared` and the module's symlink) and the Kotlin `ExternalCommandQueue.append`
(`KEY_ENQUEUED_AT`). Covered enqueue sites: Siri / App Intents, widget buttons, the iOS 18 Mark
control, the Live Activity intent, the Watch bridge (stamped when the phone receives the message),
Android `ExternalCommandReceiver` (widget click task, Wear listener), the ongoing notification, and JS
`enqueueCommand` (notification action, `/mark-current`). `commandIssuedAt()` in
`handle-external-command.ts` returns the stamp when it is a finite number, not in the future and at
most `ENQUEUED_AT_MAX_AGE_MS` (7 days = `AUTO_QAZA_MAX_LOOKBACK_MS`) old; otherwise `now`. Backward
compatible both ways: an unstamped command behaves exactly as before, and the extra JSON key is
ignored by older readers.

**iPhone** (iOS 17 and 18+):

1. Siri "Mark my Salah in Munib Tracker" with the app killed; open the app: the current Salah is
   marked. Confirm via a temporary `console.log` in `nativeDrainCommands` (or Safari Web Inspector)
   that drained items carry `enqueuedAt` near the Siri time.
2. Widget Mark button and Schedule row button, app killed: same check.
3. Live Activity Mark Salah (app suspended and killed): same check.
4. iOS 18 Control Center Mark Salah: same check.
5. Late Isha: Isha reminder → **Mark prayed** at about 23:50 (background action); do not open the app
   until after Fajr the next day (or set the clock forward 2 days). Isha for the reminder's day is
   completed; with auto-qaza on, its Qaza +1 is undone.
6. Widget "mark current" at 23:55, open the app at 06:30: Isha is marked, not Fajr.
7. Upgrade path: queue a mark on the previous build, install this one, open: the mark applies.

**Apple Watch:** mark with the phone app killed (the phone marks on launch); mark with the phone
unreachable and reconnect hours later (the mark lands on the snapshot's day if that is the delivery
day or the day before).

**Android phone:**

1. Home-screen widget Mark (Next Salah, Progress, Schedule), app killed: applies on open. Check
   `adb shell run-as app.munibtracker cat shared_prefs/munib_external_commands.xml` for
   `"enqueuedAt":<ms>`.
2. Ongoing notification in-place Mark (App Lock off) and the reminder "Mark prayed" action: same check.
3. Late Isha and "mark current at 23:55 drained 06:30" as on iPhone.

**Wear OS:** mark from the watch with the phone disconnected, reconnect later: applies to the
watch's date (stamp = phone receive time). **TV:** unaffected.

**Risks**

- Not compiled: the Swift `object["enqueuedAt"] == nil` / `NSNumber(value: Int64(...))` lines and the
  Kotlin `payload.put(KEY_ENQUEUED_AT, System.currentTimeMillis())`. The Swift file also builds into
  the Watch targets.
- Watch and Wear stamps record phone receive time, not the wrist tap (explicit `mark-prayer`s, D71;
  only the bounded day window uses the stamp).
- If iOS delivers a background notification action to JS only at the next launch, the stamp is
  launch time; the reminder's `prayerDate` must then be today or yesterday.
- `coalesceMarkCurrentCommands` collapses every `mark-current-obligatory` in one drain, including two
  taps in different Salah windows hours apart (predates the change; now detectable). Follow-up:
  coalesce only taps within about a minute.
- The stamp is read in the device's time zone at drain; a tap made in another zone can land on a
  neighbouring day.
- The instant "done" feedback (`peekAll` / `peekCommands`) still ignores the stamp.
- Builds without the native stamp reject a mark tapped two or more days before it is drained.

### 3. App Lock for Siri, App Intents, widgets, Live Activity and the ongoing notification

The design, per-surface behaviour and JS mirror are in "App Lock and native surfaces" above. Why no
`authenticationPolicy`: it is a static, build-time property of the intent type (intents target iOS
16.4 / 17.0), so it cannot follow the in-app setting, and a background intent cannot open the app.

**iPhone** (iOS 17 and 18+, Face ID device with a passcode):

1. App Lock off: every surface behaves as before (Siri, widget and row buttons, Live Activity
   in-place Mark and flip to after-Salah, the Control).
2. Turn App Lock on: within a few seconds the home and lock-screen widgets reload with no Mark
   buttons (Next Salah, Progress, Schedule rows). Tapping a widget opens the app at the PIN screen.
3. Siri on a locked iPhone: "Mark my Salah in Munib Tracker" and "Mark Asr in Munib Tracker" answer
   "Munib Tracker is locked. Open the app to mark your Salah."; after unlocking and opening the app,
   nothing was marked.
4. Shortcuts app: run "Mark my Salah": same answer, no mark.
5. Live Activity started after App Lock was turned on: in the mark window, Mark Salah opens the app
   (device unlock, PIN, then `/mark-current` marks the current Salah once).
6. Live Activity started before App Lock was turned on: tap Mark Salah: nothing is marked and it does
   not flip. Record whether it re-renders as a link after its next update.
7. iOS 18 Control Center / Lock Screen / Action button "Mark Salah" with App Lock on: nothing is
   marked (no feedback expected). Record the UX.
8. Turn App Lock off: Mark buttons return and Siri marks again.
9. Fresh install, App Lock never set: flag written as 0, behaviour unchanged.
10. Upgrade with App Lock already on: until the app has run once on the new build the flag is absent
    and surfaces behave as before. Open the app once, then repeat 2–7.

**Apple Watch:** see "Watch and Wear" below. **TV:** confirm the `EXPO_TV=1` prebuild and build on
Apple TV and Android TV; App Lock is not offered and `syncAppLockToNative` returns early.

**Android phone:**

1. App Lock off: the ongoing notification / Live Update "Mark Salah" marks in place.
2. App Lock on, then wait for the next ongoing-notification update (snapshot sync or boundary alarm)
   or toggle Live Activity off and on: in the mark window the action opens the app (device unlock on a
   secure lock screen, PIN, then `/mark-current` marks once).
3. A notification posted before App Lock was turned on: tap Mark: nothing is marked and the
   notification is re-posted with the deep-link action.

**Risks**

- Not compiled: the `if showMark, let markLabel, !ExternalCommandQueue.isAppLockEnabled(), #available(iOS 17.0, *)`
  result-builder condition, the `if state.canMarkInPlace, !…` view condition, and the two-path
  `some IntentResult & ProvidesDialog` returns (they follow existing shapes in the same files).
- The flag exists only once JS has written it (after the app has run once on the new build). If the
  write fails (Expo Go, an `ExtensionStorage` error) iOS keeps the last value: old behaviour if never
  written, "locked" if it was on.
- Stale renders: a Live Activity or iOS 18 Mark control rendered before App Lock was turned on keeps
  its in-place button until its next update; a tap does nothing with no feedback. Same for an Android
  ongoing notification until it is re-posted.
- Read-only Siri answers (Next Salah, Salah time, today's progress, Qibla) still answer while locked;
  lock-screen widgets still show progress.
- The Siri "locked" answer is English only, like the existing Siri mark dialogs.

### 4. One-tap marks from the app's own `/mark-current` callers

`/mark-current` always shows a confirm screen because anything can open that URL. Three of the app's
own callers used to open it; each now writes the private command queue directly, only where nothing
outside the app can reach the path. With App Lock on every one still opens `/mark-current` (PIN, then
the confirm tap).

| Caller                                          | Result                                   | Why                                                                                                                                                                                                                          |
| ----------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android static launcher shortcut "Mark Salah"   | **One tap** (source `launcher_shortcut`) | Targets the non-exported `MarkCurrentShortcutActivity` (explicit intent, private action, no filter, no URL). Shortcut intents start as the publishing package, so the launcher can start it; other apps and web pages cannot |
| Android App Actions / Assistant "mark my Salah" | **Still confirms**                       | Assistant can only start exported, browsable components, which any app or page can also start, so a no-confirm path would be forgeable                                                                                       |
| Focus lock "I've prayed": iOS shield action     | **One tap** (source `focus_lock`)        | The shield action extension has the App Group entitlement and compiles `targets/_shared/ExternalCommandQueue.swift`; it queues the mark and its notification opens `/tracker`                                                |
| Focus lock "I've prayed": Android overlay       | **One tap** (source `focus_lock`)        | Runs in the app process; sends the package-scoped `MARK_CURRENT` broadcast to the non-exported `ExternalCommandReceiver`, then opens `munib-tracker://tracker`                                                               |

Key files: `modules/munib-external-commands/android/.../MarkCurrentShortcutActivity.kt` (new),
`plugins/withExternalCommands.cjs` (declares it, `exported="false"`, `excludeFromRecents`, `noHistory`;
shortcut XML targets it), `modules/munib-focus-lock/android/.../FocusLockOverlay.kt`,
`targets/munib-tracker-focus-action/ShieldActionExtension.swift`, and the `launcher_shortcut` /
`focus_lock` values of `ExternalCommandSource`.

**Android phone** (Pixel launcher and at least Samsung One UI; API 26, 30, 34, 36):

1. Clean prebuild. In `android/app/src/main/AndroidManifest.xml`, `MarkCurrentShortcutActivity` is
   present with `exported="false"` and no intent filter; `res/xml/shortcuts.xml` targets it.
2. App Lock off, app killed: long-press the icon → "Mark Salah". No confirm screen; the app opens on
   the tracker, the current Salah is marked once and an Undo toast shows. Repeat backgrounded and
   foregrounded.
3. Pin the shortcut to the home screen and tap it: same result.
4. If the launcher refuses to start it (error toast, "App isn't installed"), the non-exported-target
   assumption is wrong on that launcher. Fallback: point `shortcuts.xml` back at `MainActivity` +
   `munib-tracker://mark-current` (confirm screen). Record which launchers fail.
5. Forgeability: `adb shell am start -n app.munibtracker/expo.modules.munibexternalcommands.MarkCurrentShortcutActivity`
   must fail with a permission / not-exported error.
6. App Lock on: the shortcut opens the PIN screen, then the `/mark-current` confirm; nothing is marked
   before Confirm.
7. Switch to a seasonal icon (launcher alias) and repeat 2; the shortcut moves with the
   `android.app.shortcuts` meta-data.
8. "Hey Google, mark my Salah in Munib Tracker" opens the confirm screen (expected).
9. Focus lock overlay, App Lock off: in a window, open a blocked app → "I've prayed": the app opens on
   the tracker, the Salah is marked, the window ends (overlay and focus notification gone). App Lock
   on: PIN, then confirm.

**iPhone** (Family Controls build):

1. App Lock off, strict mode: shield → "I've prayed": the blocked app closes and the confirm
   notification arrives; tapping it opens the tracker (not the confirm screen) with the Salah marked;
   the shield clears once the app has drained the mark.
2. Gentle mode: the shield lifts at once; the mark applies the next time the app runs (check that a
   running-but-suspended app picks it up on foreground).
3. With the confirm notification turned off (Reminders › Salah & adhan): the mark still queues and
   applies when the app is next opened.
4. App Lock on: the notification opens the PIN screen, then the confirm screen; the shield queued
   nothing.
5. The extension's memory and time limits are not hit (the queue write is a small UserDefaults write).

**Apple Watch / Wear / TV:** not affected; confirm the TV prebuild contains neither the activity (the
plugin is phone-only) nor the focus targets.

**Risks**

- Not compiled: the new activity, and the shield action's use of `ExternalCommandQueue`. The latter
  depends on apple-targets linking `targets/_shared` into the shield-action target (inferred from
  `with-xcode-changes.js` calling `configureTargetWithGlobalSharedAssets` for every target and the
  Watch target already using `_shared` types). If it is not linked, the extension fails to compile.
- OEM launchers that resolve the shortcut intent themselves may not start a non-exported activity
  (step 4 has the fallback). `Theme.Translucent.NoTitleBar` should not flash, but some OEMs may show a
  brief transition.
- The Android overlay broadcast is asynchronous: the app can open and drain before the receiver has
  queued the mark. The queue write broadcasts `COMMANDS_QUEUED`, which triggers a second drain in a
  running app, so the mark should land within about a second. If `munib-external-commands` were ever
  missing from a build the broadcast is dropped silently (the tracker still opens).
- The iOS shield notification still reads "Tap to confirm your Salah…". Opening the app now applies
  the already-queued mark, so it stays roughly true; new copy needs 24 locales.

### 5. Gate everything while App Lock is on, watches included

**Rule:** with App Lock on, no surface may mark a Salah until the user has passed the app's PIN. With
App Lock off nothing changes.

**5a. Salah reminder "Mark prayed" (iOS and Android).** `registerPrayerNowCategory()` in
`src/notifications/scheduler.ts`; `setReminderMarkActionOpensApp(on)` re-registers the `prayer_now`
category whenever App Lock changes (no-op when unchanged; kept across locale re-registration). While
on, Mark uses `{ opensAppToForeground: true, isAuthenticationRequired: true }`
(`isAuthenticationRequired` is iOS-only in expo-notifications 58.1.10; on Android
`opensAppToForeground` makes the action an activity PendingIntent). In `notification-provider.tsx`,
while `isAppLockOnNow()` is true the Mark response opens `/mark-current` instead of
`markFromNotification`. Snooze is unchanged. Verify:

1. iPhone: App Lock on, a reminder fires on the Lock Screen → "Mark prayed" asks for Face ID /
   passcode, opens the app at the PIN screen, then the confirm screen; nothing is marked before
   Confirm. App Lock off: the background mark works as before. Snooze unaffected.
2. iPhone: a reminder delivered before App Lock was turned on, then tap Mark. Record whether iOS uses
   the re-registered category (expected yes: categories are looked up at action time).
3. Android: as iPhone; on a secure lock screen the device unlock comes first.
4. Android: a reminder posted before App Lock was turned on keeps its broadcast action; tapping it runs
   JS → `isAppLockOnNow()` → opens `/mark-current`. Confirm nothing is marked before PIN and Confirm.

Risks: before the PIN state has loaded (cold start straight from the action) `isAppLockOnNow()` reads
false and the mark is queued; the drain backstop (5d) then holds it until the PIN is entered and applies
it without the confirm screen. With `opensAppToForeground: false` and the app killed, expo-notifications
does not deliver the response at all (upstream; unchanged with App Lock off).

**5b. Android home-screen and lock-screen widget Mark.** `AsyncFunction("isAppLockEnabled")` (Kotlin) and
`nativeIsAppLockEnabled()`. The headless renderers (`renderNextPrayerWidget`,
`renderPrayerScheduleWidget`, `renderPrayerProgressWidget`) read the flag and pass
`widgetMarkControl(...)`: off = the in-app mark broadcast; on = an `OPEN_URI`
`munib-tracker://mark-current` click. Defence in depth: `handleWidgetMarkClick` ignores a
broadcast-style tap while locked (no fake tick, redraws every widget) and `ExternalCommandReceiver`
refuses every mark while the flag is set. Verify (Pixel + Samsung):

1. App Lock off: Mark marks in the background as before.
2. App Lock on: within about 2 s (snapshot sync debounce) every widget's Mark opens the app at the PIN,
   then the confirm screen.
3. Tap a widget drawn before the switch, if one can be caught: no mark, widgets redraw.
4. Wear marks are refused (5c).
5. Lock-screen widgets (Android 15+ hub / tablets): compact strip / inline surfaces have no Mark; a
   full card behaves as in step 2.

Risks: the flag write and the widget refresh are separate; if the refresh runs first, widgets keep the
old Mark until the next redraw (the receiver still refuses). The receiver refusal also drops
focus-lock overlay marks, which is fine because the overlay only broadcasts with App Lock off.

**5c. Apple Watch and Wear OS.** The snapshot carries `WidgetSnapshot.appLocked` (from
`useWidgetSnapshotSync`, same "on" rule) and `strings.appLocked` (`widgets.watch.appLocked`, 24
locales); a change re-syncs and re-pushes (WatchConnectivity application context, Wear DataItem).
Apple Watch: optional `appLocked` fields (older snapshots still decode); `WatchPrayerModel.mark(_:)`
refuses; the Now page replaces Mark with a hint; Today rows are disabled with a hint. Wear OS:
`WearSnapshot.appLocked` / `appLockedMessage`, `DayState.appLocked`; `isMarkable` false, no Mark chip on
tiles or app; rows not clickable and `mark()` refuses; tiles show the message as footer. The phone is
authoritative: iOS `WatchBridge.enqueueFromWatchMessage` drops watch commands while the App Group flag
is set, Android `ExternalCommandReceiver` refuses (the Wear listener already deleted the DataItem), and
JS `isRefusedWhileAppLocked` drops `watch` / `wear` marks in the drain (old native builds and items
queued before the update). Verify:

1. Apple Watch: App Lock on (phone): the Now page shows "Open Munib Tracker on your phone to mark"
   instead of Mark; Today rows cannot be marked. App Lock off: Mark returns.
2. Apple Watch stale flag: phone in airplane mode, turn App Lock on, mark on the watch (old snapshot),
   reconnect. The phone drops it; the optimistic tick clears after the 120 s echo grace.
3. Complications unchanged (no marking).
4. Wear OS: the same on the app, the Next Salah tile and the Today tile (no Mark chip, footer message);
   a stale-snapshot mark is refused by the phone; the message is translated (check ar / ur).
5. App Lock off: Mark returns on both watches after the next snapshot push.

Risks: the watch learns the flag only when a snapshot arrives; until then it offers Mark and the phone
refuses silently ("Sent to your phone", tick disappears later, no explicit "refused" message). A Wear
mark queued offline before App Lock was turned on is refused on arrival; refused marks are lost by
design (the user marks in the app). Not compiled: the Swift `if markable != nil, model.appLocked, …`
view branch, the Kotlin `DayState` default parameter, the tile `when` branches.

**5d. JS drain backstop (all paths, old native builds too).** `useExternalCommandProcessor` /
`shouldHoldExternalCommands` hold the native queue until the PIN state has loaded and, with App Lock on,
while the PIN gate is up (`deferActionsUntilPinUnlock`) or the app is not in the foreground. Held
commands stay in the durable native queue (a kill loses nothing) and apply once the hold lifts, judged
as of their `enqueuedAt`. Foreground sets state and the drain effect runs after the render in which the
PIN provider's lock decision for the same event has landed. A command the handler defers is re-enqueued
natively (stamp kept). `open-route` commands are held too. With App Lock off the only difference is
that the first drain waits for the PIN state (milliseconds). Verify (both phones, App Lock on, timeout
"Immediately", then "After 1 minute"):

1. Widget / Siri / notification mark with the app in the background → bring it forward → PIN screen →
   nothing marked yet → enter the PIN → the mark applies once (toast + Undo) for the right Salah.
2. Same, but kill the app before entering the PIN, relaunch, enter the PIN: the mark still applies.
3. Timeout "After 1 minute": leave for 10 s and return: no PIN, queued marks apply at once.

Risks: the same-event ordering relies on React batching both AppState listeners' state updates into one
render; a future React / RN change could let a foreground drain run one render before the lock. On iOS
`AppState.currentState` can be `inactive` at a cold launch: with App Lock on the drain then waits for the
first `active` event (nothing is lost).

### 6. "Estimated" polar times on native surfaces (D79)

**The rule (all surfaces):** the "≈" stays on every estimated time string (JS builds it, so old
native builds keep showing it). Where there is room for one more line, the surface adds the
localized caption `strings.estimated` ("Estimated", from `polar.estimated`) once, never instead of
the "≈". Every spoken label (VoiceOver, TalkBack, Siri) says the time as `strings.timeEstimated`
("20:34 (estimated)", `{{time}}` filled natively, "≈" removed). A countdown toward an estimated
time is marked "≈" too: in the JS-built text (`countdownLabel`, `lockScreenDetail`, Ramadan
countdown, Live Activity `remainingLabel`) and, for native live timers, by a leading "≈". The "≈"
is never redundant: a caption reads "Estimated" once for a card, while the "≈" says which times it
applies to.

**Snapshot (JS, tested):**

- Optional flags: `schedule.rows[].estimated` (and `tomorrowRows`), plus `nextPrayer.estimated` /
  `currentEstimated` / `followingEstimated` and `ramadan.suhoorEstimated` / `iftarEstimated` /
  `targetEstimated`.
- `strings.estimated` and `strings.timeEstimated`, reusing the existing `polar.*` keys in all 24
  locales, so no catalog change was needed.
- The resolvers carry the flags when the next Salah rolls over: JS `resolveSnapshotAt` (Android)
  and Swift `WidgetTimeResolver`. Snapshot accessibility labels use the spoken form.
- Helpers: `src/lib/appSurfaces/widgets/estimated-time.ts` (JS), `WidgetEstimate` /
  `EstimatedAccessibilityLabel` (Swift), `WearSnapshot.spokenTime` / `estimatedCaption` (Kotlin).
- Older native builds ignore the new fields.

| Surface                          | Shows (estimated)                                                                                                                                                                                                       | Spoken                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| iOS Next Salah widget            | "≈" time; caption under it (not small); "≈" before the live timer; following time "≈"                                                                                                                                   | snapshot `accessibilityLabel`; lock-screen families use it too |
| iOS Schedule widget              | "≈" rows; one "≈ Estimated" legend (not small)                                                                                                                                                                          | each row "(estimated)"; lock-screen line spoken                |
| iOS Suhoor & Iftar widget        | "≈" times; "≈" before the timer; legend (not small)                                                                                                                                                                     | snapshot label                                                 |
| iOS 18 controls                  | no time shown (unchanged)                                                                                                                                                                                               | —                                                              |
| Siri "next Salah" / "Salah time" | —                                                                                                                                                                                                                       | "20:34 (estimated)"                                            |
| Live Activity                    | lock screen meta line and expanded island "at ≈20:34 · Estimated"; "≈ Remaining" over the timer; compact island "≈20:34"                                                                                                | compact clock reads the "· Estimated" line                     |
| Apple Watch app                  | "≈" time; caption under the ring; "≈" before the countdown                                                                                                                                                              | Now / Today rows "(estimated)"                                 |
| Watch complications              | "≈" only (no room)                                                                                                                                                                                                      | spoken label on Next Salah, Schedule, Suhoor & Iftar           |
| Android widgets (JS)             | "≈" times + marked countdown; caption (Next Salah, not small), "≈ Estimated" legend (Schedule, Suhoor & Iftar)                                                                                                          | snapshot labels                                                |
| Android ongoing notification     | content text "at ≈20:34 · Estimated"; sub-text "≈ Remaining"                                                                                                                                                            | the same text                                                  |
| Wear app                         | "≈" time + caption; countdown "≈ in 2 h"                                                                                                                                                                                | time and rows "(estimated)"                                    |
| Wear tiles / complication        | "≈" only (no room)                                                                                                                                                                                                      | tile and complication descriptions "(estimated)"               |
| Focus lock (2026-11-30)          | shield / overlay body, iOS "Tap to confirm" notification and Android ongoing focus notification add "Based on an estimated Salah time." for an estimated window (optional `estimated` / `estimatedNote` payload fields) | the same text                                                  |

**Verify** with a polar location (Tromsø, 69.65° N, any date 20 May – 22 July, evening, default
polar method) and a normal location (Makkah or London) as the control. At the control nothing
changes: no "≈", no caption, labels as before.

1. **iPhone:**
   - Next Salah widget: small shows "≈" and no caption; medium shows the caption and the "≈" timer.
   - Schedule widget: small / medium / large, check the legend appears on medium and large only.
   - Suhoor & Iftar widget.
   - Lock-screen families, with VoiceOver: each says "estimated".
   - Siri "When is the next Salah in Munib Tracker": the answer says "estimated".
   - Live Activity: lock screen, expanded and compact Dynamic Island, VoiceOver on compact.
   - Check that no text truncates badly in Arabic or Urdu.
2. **Apple Watch:** Now page (caption, "≈" countdown, VoiceOver), Today rows (VoiceOver), and the
   Next Salah, Schedule and Suhoor & Iftar complications in every family (VoiceOver).
3. **Android phone:**
   - Next Salah, Schedule and Suhoor & Iftar widgets at 2×2, 4×2 and 4×4, plus the lock-screen
     strip.
   - TalkBack on the widgets.
   - Ongoing notification / Live Update: content text and sub-text.
4. **Wear OS:** app hero, rows (TalkBack), Next Salah and Today tiles (TalkBack) and the Next Salah
   complication (TalkBack).
5. **Roll-over:** let an Adhan pass with the app closed. The next estimated time keeps its caption
   and spoken form, and a non-estimated next time loses them.
6. **TV:** unaffected (none of these surfaces exist there).

**Risks:**

- **Not compiled:**
  - Swift: the `HStack` around the live timer (layout in small families); the `@ViewBuilder`
    `ViewModifier`; the conditional `accessibilityText`.
  - Kotlin: the `when` branch with an assignment in the Wear complication.
- **Compact Dynamic Island / minimal / Watch Smart Stack:** the live timer itself isn't marked
  (no room; a prefix next to `Text(timerInterval:)` risks the layout collapse noted in
  `PrayerLiveActivity.swift`).
- **Watch complication timers:** not marked either (spoken labels do say "estimated").
- **Live Activity accessibility:** VoiceOver may still pronounce "≈" ("almost equal to") on the
  lock screen before reading "Estimated".
- **Live Activity strings:** the caption lengthens `prayerTimeLabel`. Within the 3,500-byte cap
  (`state.test.ts`), but the meta line may truncate with a long location.

### Other native changes not yet built

- **Apple sign-in nonce on iOS:** sign in with Apple on a device against the new API (the iOS native
  module now sends a nonce).
- **TV pairing:** pair a TV on a new build; an old TV build now fails by design (see
  [`PRODUCTION.md`](./PRODUCTION.md#release-runbook-2026-11-30-hardening)).
- **Native share sheet and large backups:** export and import a multi-megabyte passphrase-protected
  backup on each platform (native share sheet for "Share as text", web scrypt speed, clipboard).
- **Visual and interaction QA (Jest only so far):** kids-link confirm, mark-current confirm, Manage
  circle (incl. ownership transfer), backup passphrase, device-handoff notice, App Lock disclosure
  step; iOS, Android and web, including RTL locales.

## Related

- Shipped features: [`FEATURES.md`](./FEATURES.md) NF-1.18 / NF-1.19 / NF-2.14 / NF-2.15
- Device support: [`DEVICES.md`](./DEVICES.md)
- Doc index: [`README.md`](./README.md)
