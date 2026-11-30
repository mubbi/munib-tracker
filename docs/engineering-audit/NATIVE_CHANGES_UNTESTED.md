# Native changes written without a build (verify before release)

**Status: UNTESTED.** The Swift and Kotlin below were written on Windows, with no Xcode, no
Gradle build, no emulator and no prebuild, with the owner's explicit approval (2026-11-30). None of
it has been compiled. The JS side is covered by Jest and `tsc`, and
`modules/munib-external-commands/native-contract.test.js` checks the cross-language contracts (shared
keys, every mark path gated, `FLAG_SECURE` on the UI thread) by reading the sources. It cannot catch
a compile error or a runtime fault.

Before the next native release, a developer with a Mac and an Android toolchain must:

1. `pnpm cleanbuild:app:ios` and `pnpm cleanbuild:app:android`, then build the app and every
   extension (widgets, App Intents, Watch, Watch widgets) and the `:wear` module.
2. Work through the per-change checklists below on real devices or simulators.
3. Run `pnpm prebuild:app:tv` (and build tvOS + Leanback) to confirm TV is unaffected.
4. Remove the "UNTESTED ON DEVICE" comments in the touched native files and update this page.

Audit references: MOB-SEC-9 and MOB-SEC-15 (mobile security audit), MOB-Q-1 (mobile quality audit).

---

## 1. Android `FLAG_SECURE` while App Lock is on (MOB-SEC-9)

### Files touched

| File                                                                                                                               | Change                                                                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/modules/munib-external-commands/android/src/main/java/expo/modules/munibexternalcommands/MunibExternalCommandsModule.kt` | New `AsyncFunction("setSecureWindow")` on `Queues.MAIN`; imports `android.view.WindowManager`, `expo.modules.kotlin.functions.Queues` |
| `apps/app/src/lib/external-commands/native-bridge.ts`                                                                              | `nativeSetSecureWindow(enabled)` (Android only; false when missing or failed)                                                         |
| `apps/app/src/features/pin-lock/lib/app-lock-native.ts` (new)                                                                      | `syncAppLockToNative`, `reapplySecureWindow`                                                                                          |
| `apps/app/src/features/pin-lock/components/app-lock-native-sync.tsx` (new)                                                         | Calls them after PIN hydration, on every App Lock change, and on every foreground while on                                            |
| `apps/app/src/features/pin-lock/components/pin-lock-gate.tsx`                                                                      | Renders `<AppLockNativeSync />`                                                                                                       |
| `apps/app/src/features/pin-lock/components/pin-privacy-cover.tsx`                                                                  | Comment only (behaviour unchanged)                                                                                                    |
| Tests                                                                                                                              | `app-lock-native.test.ts`, `app-lock-native-sync.test.tsx` (new), `native-bridge.test.ts`, `native-contract.test.js` (new)            |

### What it does

When App Lock is on (enabled and a PIN is stored, the same rule as the JS privacy cover),
`FLAG_SECURE` is added to the current activity's window. Recents then shows a blank thumbnail, and
screenshots and screen recording are blocked. The flag is cleared when App Lock is turned off, and
re-applied every time the app returns to the foreground, because an activity recreated in the
background starts with a fresh window. It is a no-op on iOS, web and TV (the module isn't linked on
TV, and JS gates on `Platform.OS` and `isTV()`). The JS privacy cover is unchanged.

### Verify on device

**Android phone** (API 26, 30, 34, 36; at least one Samsung):

1. Build installs and launches. Logcat shows no `NoSuchMethodError` or module-registration errors
   for `MunibExternalCommands`.
2. App Lock off: open recents. The thumbnail shows the app. Screenshots work.
3. Turn App Lock on (Settings › App lock › set a PIN). Without restarting:
   - Recents thumbnail is blank or black.
   - A screenshot (power + volume down) is blocked with the system's "can't take screenshot"
     message.
   - Screen recording shows black.
4. Kill the app and cold start with App Lock on. Recents and screenshots are blocked again, both
   before and after entering the PIN.
5. Turn App Lock off. Screenshots work again immediately, without a restart.
6. With App Lock on, open a React Native `Modal` (for example a bottom sheet or a confirm dialog)
   and try a screenshot. Record whether the dialog's window is captured. See the risks below.
7. With App Lock on, rotate, switch dark/light mode, change the font size and split-screen. After
   each, try a screenshot (activity recreation).
8. "Don't keep activities" (Developer options) on: background, return, try a screenshot.
9. Reset app data, and sign out with App Lock on. App Lock turns off, so screenshots work again.

**iPhone:** nothing changes. Screenshots still work; the JS privacy cover still hides the
app-switcher snapshot.

**TV:** `EXPO_TV=1` prebuild is unaffected (no plugin or config changes; the module is in
`TV_EXCLUDED_PACKAGES`). Android TV: App Lock isn't offered; screenshots via adb work.

### Risks I could not rule out by reading

- **Not compiled.** `appContext.currentActivity?.window` and `.runOnQueue(Queues.MAIN)` follow
  the patterns in `munib-tv-home` and `munib-nearby`, but haven't been built against this exact
  expo-modules-core.
- **Separate windows.** `FLAG_SECURE` covers the activity window only. React Native `Modal`s and
  other dialogs are separate windows and don't inherit it, so their contents may appear in
  screenshots. The recents task snapshot is expected to be blank anyway, but this needs confirming.
- **Activity recreated while in the foreground.** If a configuration change recreates the activity
  without an `AppState` change, the flag is lost until the next background → foreground. Expo's
  `configChanges` usually prevents recreation.
- **First call.** If no activity is attached yet when the PIN state hydrates, the call returns
  false. The flag is only applied at the next foreground.
- **Product side effects.** While App Lock is on, every screenshot is blocked: sharing a Qur'an
  page, bug reports, Assistant's "screen context" and casting all see black. This is the audit's
  recommendation, but the owner should confirm it.

---

## 2. `enqueuedAt` on external commands (MOB-Q-1 follow-up)

### Files touched

| File                                                                                                                                                                                        | Change                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/targets/_shared/ExternalCommandQueue.swift` (also compiled into the `MunibExternalCommands` pod via the `modules/munib-external-commands/ios/ExternalCommandQueue.swift` symlink) | `appendCommandJson` now appends `stampedWithEnqueuedAt(json)`, which adds `enqueuedAt` (epoch ms, `NSNumber(Int64)`) unless the payload already has one. Unparseable JSON is appended unchanged |
| `.../munibexternalcommands/MunibExternalCommandsModule.kt`                                                                                                                                  | `ExternalCommandQueue.append` puts `enqueuedAt = System.currentTimeMillis()` unless present (`KEY_ENQUEUED_AT`)                                                                                 |
| `apps/app/src/lib/external-commands/types.ts`                                                                                                                                               | `enqueuedAt?: number` on every `ExternalCommand`; the JS-side `QueuedCommand` keeps its ISO-string `enqueuedAt`                                                                                 |
| `apps/app/src/lib/external-commands/handle-external-command.ts`                                                                                                                             | `commandIssuedAt()`, `ENQUEUED_AT_MAX_AGE_MS`; the handler judges every command as of the issue instant                                                                                         |
| `apps/app/src/lib/external-commands/native-bridge.ts`                                                                                                                                       | Doc comment only (the drain already passed unknown fields through)                                                                                                                              |
| Tests                                                                                                                                                                                       | `handle-external-command.test.ts`, `handle-external-command.auto-qaza.test.ts`, `native-bridge.test.ts`, `native-contract.test.js`                                                              |

### What it does

Every enqueue site goes through the two queue functions, so all of them are stamped:

- Siri / App Intents, widget buttons, the iOS 18 Mark control and the Live Activity intent (Swift).
- The Watch bridge (Swift, stamped when the phone receives the message).
- Android `ExternalCommandReceiver` (widget click task, Wear listener) and the ongoing
  notification.
- JS `enqueueCommand`: the notification "Mark prayed" action and `/mark-current`.

In JS, `commandIssuedAt(command, now)` returns the stamp when it is a finite number, not in the
future, and at most `ENQUEUED_AT_MAX_AGE_MS` old. Otherwise it returns `now`. The handler then:

- resolves "mark current" at that instant, with that day's statuses;
- accepts a named mark whose `date` is the issue day or the day before
  (`MARK_COMMAND_MAX_DAYS_BACK = 1`, now counted from the issue day);
- applies the "last night's Isha before Fajr" and "not started" rules at that instant.

**Limit choice:** `ENQUEUED_AT_MAX_AGE_MS = AUTO_QAZA_MAX_LOOKBACK_MS` (7 days). Auto-qaza never
judges a Salah older than that. Inside the window, a queued tap is the user's own statement and
overrides an automatic "missed": marking it completed also takes back the auto-added Qaza, as the
existing yesterday-Isha path already does. An older stamp is more likely a clock change or a stuck
queue than a real tap, so it is treated as unstamped.

**Backward compatibility**

- _Old native build or pre-update items, new JS:_ no `enqueuedAt`, so `commandIssuedAt` returns
  `now` and every rule is exactly as before. All pre-existing tests still pass unchanged.
- _New native, JS that ignores the field:_ the field is extra JSON. JS `JSON.parse`, Swift
  `WidgetTimeResolver.pendingCommands` (`[String: Any]`) and the Android widget peek all ignore
  unknown keys.
- JS doesn't add its own stamp (no OTA updates, so JS and native always ship together).

### Verify on device

**iPhone** (iOS 17 and 18+):

1. Siri "Mark my Salah in Munib Tracker" with the app killed. Open the app: the current Salah is
   marked. Add a temporary `console.log` in `nativeDrainCommands`, or use the Safari Web Inspector,
   to confirm drained items carry `enqueuedAt` close to the Siri time.
2. Widget Mark button and Schedule row button, app killed. Same check.
3. Live Activity Mark Salah (app suspended and killed). Same check.
4. iOS 18 Control Center Mark Salah. Same check.
5. Late Isha (MOB-Q-1): Isha reminder → tap **Mark prayed** at about 23:50 (background action).
   Don't open the app until after Fajr the next day, or set the clock forward 2 days. Open the app:
   Isha for the reminder's day is completed. With auto-qaza on, it is completed and its Qaza +1
   undone.
6. Widget "mark current" at 23:55, then open the app at 06:30. Isha (the evening's Salah) is
   marked, not Fajr.
7. Upgrade path: queue a mark on the previous build, install this build, open. The mark applies as
   before.

**Apple Watch:**

1. Mark from the watch with the phone app killed. The phone marks it on launch.
2. Mark with the phone unreachable (airplane mode). Reconnect hours later. The mark lands on the
   snapshot's day if that is the delivery day or the day before.

**Android phone:**

1. Home-screen widget Mark (Next Salah, Progress, Schedule) with the app killed. On open, the mark
   applies. Check the `munib_external_commands` prefs
   (`adb shell run-as app.munibtracker cat shared_prefs/munib_external_commands.xml`): queued items
   contain `"enqueuedAt":<ms>`.
2. Ongoing notification in-place Mark (App Lock off). Same check.
3. Reminder "Mark prayed" action. Same check.
4. Late Isha and "mark current at 23:55 drained 06:30" as on iPhone.

**Wear OS:** mark from the watch with the phone disconnected; reconnect later. The mark applies to
the watch's date. The stamp is the phone's receive time.

**TV:** unaffected (no TV code path enqueues; the module isn't linked).

### Risks I could not rule out by reading

- **Not compiled.** The Swift `object["enqueuedAt"] == nil` / `NSNumber(value: Int64(...))` lines
  and the Kotlin `payload.put(KEY_ENQUEUED_AT, System.currentTimeMillis())` haven't been built.
  The Swift file is also compiled into the watch targets.
- **Watch and Wear stamps.** They record when the phone received the mark, not the wrist tap. Both
  are explicit `mark-prayer`s (D71), so only the day window uses the stamp, which is bounded.
- **iOS notification action with the app killed.** If iOS delivers the background action response
  to JS only at the next launch, the JS enqueue (and so the stamp) happens at launch. That case
  behaves as before: the reminder's `prayerDate` must be today or yesterday at launch.
- **Coalescing.** `coalesceMarkCurrentCommands` still collapses every `mark-current-obligatory` in
  one drain pass, including two taps made in different Salah windows hours apart. This predates the
  change and is now detectable. Follow-up: coalesce only taps within about a minute of each other.
- **Time zones.** The stamp is read in the device's current time zone at drain. A tap made in
  another time zone can land on a neighbouring local day.
- **Widget peek.** The instant "done" feedback (`peekAll` / `peekCommands`) still ignores the stamp,
  as before.

---

## 3. App Lock for Siri / App Intents / widget / Live Activity marks (MOB-SEC-15)

### Files touched

| File                                                                                                                           | Change                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/targets/_shared/ExternalCommandQueue.swift`                                                                          | `appLockKey = "app_lock_enabled_v1"`, `isAppLockEnabled()` (App Group `bool(forKey:)`; missing = off)                                                           |
| `apps/app/targets/munib-tracker-intents/_shared/MunibAppIntents.swift`                                                         | `MarkCurrentSalahIntent`, `MarkSalahIntent`: when locked, return the dialog "Munib Tracker is locked. Open the app to mark your Salah." and queue nothing       |
| `apps/app/targets/_shared/WidgetDesign.swift`                                                                                  | Card Mark button hidden when locked (the tap falls through to `widgetURL`); `MarkCurrentSalahWidgetIntent` / `MarkNamedSalahIntent` refuse to queue when locked |
| `apps/app/targets/munib-tracker-widgets/PrayerWidgets.swift`                                                                   | Schedule row Mark buttons hidden when locked                                                                                                                    |
| `apps/app/targets/munib-tracker-widgets/PrayerLiveActivity.swift`                                                              | Mark Salah becomes `Link(state.primaryActionURL)` (= `munib-tracker://mark-current` in the mark phase) when locked                                              |
| `apps/app/targets/munib-tracker-widgets/_shared/PrayerLiveActivityIntents.swift`                                               | `MarkSalahLiveActivityIntent` refuses to queue or flip when locked                                                                                              |
| `.../munibexternalcommands/MunibExternalCommandsModule.kt`                                                                     | `KEY_APP_LOCK`, `isAppLockEnabled(context)`, `setAppLockEnabled(context, enabled)`, `AsyncFunction("setAppLockEnabled")`                                        |
| `.../munibexternalcommands/OngoingSalahNotification.kt`                                                                        | Mark-phase action = `actionIntent` (deep link `/mark-current`) when locked; `markFromNotification` re-posts instead of marking when locked                      |
| `apps/app/src/lib/appSurfaces/config.ts`                                                                                       | `APP_LOCK_FLAG_KEY`                                                                                                                                             |
| `apps/app/src/lib/external-commands/native-bridge.ts`                                                                          | `nativeSetAppLockEnabled` (Android only)                                                                                                                        |
| `apps/app/src/features/pin-lock/lib/app-lock-native.ts`, `components/app-lock-native-sync.tsx`, `components/pin-lock-gate.tsx` | JS mirror. iOS: `ExtensionStorage.set(key, 1/0)` + `reloadWidget()` + `reloadControls()`. Android: `setAppLockEnabled`                                          |
| Tests                                                                                                                          | as in 1, plus `native-contract.test.js` (every mark intent checks the flag before it queues; views gated; one key in JS / Swift / Kotlin)                       |

### Design: why no `authenticationPolicy`

The intents declare iOS 16.4 (main app) and 17.0 (extensions) deployment targets.
`authenticationPolicy` is a static property the system reads from the intent type, so it can't
follow the in-app App Lock setting. Setting it unconditionally would change behaviour with App
Lock off, which was out of scope. A background intent in the App Intents or widget extension can't
open the app either. So each surface does the closest safe thing:

- **Siri:** answers "locked, open the app" and queues nothing.
- **Widgets:** hide Mark, so a tap opens the app through `widgetURL` and the PIN gate.
- **Live Activity:** uses the `/mark-current` deep link, which opens the app; after the PIN,
  `/mark-current` queues the mark.
- **Android ongoing notification:** opens `/mark-current`. The OS also asks for the device unlock
  before launching an activity from a secure lock screen.

The intents keep a guard too, for renders made before the flag changed and for the iOS 18 control.
With App Lock off, nothing changes on any surface.

### Verify on device

**iPhone** (iOS 17 and 18+, Face ID device with a passcode):

1. App Lock **off**: every surface behaves exactly as before. Siri marks, widget and row buttons
   mark in place, Live Activity marks in place and flips to after-Salah, the Control marks.
2. Turn App Lock **on** in the app. Within a few seconds the home and lock-screen widgets reload,
   with no Mark buttons on Next Salah, Progress or Schedule rows. Tapping the widget opens the app
   at the PIN screen.
3. Siri on a locked iPhone: "Mark my Salah in Munib Tracker" and "Mark Asr in Munib Tracker" both
   answer "Munib Tracker is locked. Open the app to mark your Salah." After unlocking and opening
   the app, nothing was marked.
4. Shortcuts app: run "Mark my Salah". Same answer, no mark.
5. Live Activity started **after** App Lock was turned on: in the mark window, Mark Salah opens the
   app (device unlock, then PIN, then `/mark-current` marks the current Salah once).
6. Live Activity started **before** App Lock was turned on: tap Mark Salah. Nothing is marked and
   the activity doesn't flip. Record whether it re-renders as a link after its next update.
7. iOS 18 Control Center / Lock Screen / Action button "Mark Salah" with App Lock on: nothing is
   marked. Record the UX: no feedback is expected.
8. Turn App Lock off. Widgets get their Mark buttons back and Siri marks again.
9. Fresh install and first launch with App Lock never set: flag written as 0; behaviour unchanged.
10. Upgrade from the previous build with App Lock already on: until the app has been opened once
    on the new build, the flag is absent and the surfaces behave as before. Open the app once, then
    repeat 2–7.

**Apple Watch:** watch marks are unchanged (they come over WatchConnectivity, not these intents).
With App Lock on, a watch mark is still applied by the phone. Confirm and record.

**Android phone:**

1. App Lock off: the ongoing notification / Live Update "Mark Salah" marks in place (unchanged).
2. App Lock on, then wait for the next ongoing-notification update (snapshot sync or a boundary
   alarm) or toggle "Live Activity" off and on. In the mark window the action now opens the app:
   device unlock on a secure lock screen, then PIN, then `/mark-current` marks once.
3. With a notification posted before App Lock was turned on, tap Mark: nothing is marked, and the
   notification is re-posted with the deep-link action.
4. Home-screen widget Mark, Wear marks and the reminder "Mark prayed" action are **unchanged** by
   design (see risks). Confirm they still work.

**Wear OS:** unchanged; marks still arrive.

**TV:** no change. Confirm `EXPO_TV=1` prebuild and build on Apple TV and Android TV. App Lock
isn't offered on TV, and `syncAppLockToNative` returns early on TV.

### Risks and gaps I could not rule out by reading

- **Not compiled.** In particular, the `if showMark, let markLabel, !ExternalCommandQueue.isAppLockEnabled(), #available(iOS 17.0, *)`
  result-builder condition, the `if state.canMarkInPlace, !…` view condition, and the two-path
  `some IntentResult & ProvidesDialog` returns. They follow existing shapes in the same files but
  haven't been built.
- **Flag absent until the app runs once on the new build.** The mirror is written by JS when the
  PIN state hydrates. If JS fails to write it (Expo Go, an ExtensionStorage error), iOS keeps the
  last value: the old behaviour if never written, or "locked" if it was on.
- **Stale renders.** A Live Activity rendered before App Lock was turned on keeps its in-place
  button until its next content update; a tap then does nothing, with no feedback. The same goes
  for the iOS 18 Mark control while locked, and for an Android ongoing notification until it is
  re-posted.
- **Not gated:**
  - **Reminder "Mark prayed" action (iOS and Android).** It is registered by expo-notifications
    with `opensAppToForeground: false` and no `isAuthenticationRequired`, so a lock-screen tap
    still queues a mark. Follow-up: re-register the `prayer_now` category with
    `isAuthenticationRequired: true` (iOS) while App Lock is on.
  - **Android home-screen widget Mark.** The device is already unlocked on the home screen. A
    receiver can't launch an activity from the background (background-activity-start limits), so
    there is no clean in-receiver redirect. The clean route would be rendering the Mark control as
    `OPEN_URI munib-tracker://mark-current` in `AndroidSurfaceCard` while locked, which needs the
    flag in the headless widget renderer. Not done.
  - **Android lock-screen widgets** (`withAndroidLockScreenWidgets`). Same as above.
  - **Watch / Wear marks.** These come from paired devices, not lock-screen intents.
  - **Read-only Siri answers.** Next Salah, Salah time, today's progress and Qibla still answer
    while locked. They are read-only, but progress and streak are personal. Lock-screen widgets
    still show progress.
- **No JS backstop.** The JS drain still applies a queued mark at once if the app process is alive
  in the background and not yet re-locked (the PIN re-locks on foreground). A small JS follow-up
  could defer drains while App Lock is on and `AppState` isn't `active`. Not done, because it would
  also delay Watch / Wear marks.
- **Siri's locked answer is English only.** The existing mark dialogs are English literals too.

---

## 4. One-tap marks from the app's own `/mark-current` callers (follow-up to MOB-SEC-5)

`/mark-current` now always shows a confirm screen, because anything can open that URL. Three of
the app's own callers used to open it. Each one now writes the private command queue directly,
but only where nothing outside the app can reach that path. With App Lock on, every one of them
still opens `/mark-current`: the PIN comes first, then the confirm tap.

| Caller                                          | Result                                   | Why                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android static launcher shortcut "Mark Salah"   | **One tap** (source `launcher_shortcut`) | It now targets the non-exported `MarkCurrentShortcutActivity` with an explicit intent and a private action. Shortcut intents are started for the publishing package (`LauncherApps.startShortcut`), so the launcher can start a non-exported activity of ours. Other apps and web pages can't: no export, no intent filter, no URL |
| Android App Actions / Assistant "mark my Salah" | **Still confirms**                       | Assistant fulfils through a deep link and runs in Google's app, so it can only start exported, browsable components. Any app or web page can start those too, so a path that marks without confirming would be forgeable. The entity stays `munib-tracker://mark-current`                                                          |
| Focus lock "I've prayed": iOS shield action     | **One tap** (source `focus_lock`)        | The shield action extension has the App Group entitlement (`targets/munib-tracker-focus-action/expo-target.config.js`) and compiles `targets/_shared/ExternalCommandQueue.swift` (apple-targets links the global `_shared` folder into every target). It queues the mark; its notification then opens `/tracker`                   |
| Focus lock "I've prayed": Android overlay       | **One tap** (source `focus_lock`)        | The overlay runs in the app process. It sends the package-scoped `MARK_CURRENT` broadcast to the non-exported `ExternalCommandReceiver` (the widget / Wear path), then opens `munib-tracker://tracker`                                                                                                                             |

### Files touched

| File                                                                                        | Change                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/app/modules/munib-external-commands/android/.../MarkCurrentShortcutActivity.kt` (new) | Trampoline: App Lock on → opens `munib-tracker://mark-current`; off → `ExternalCommandQueue.append(mark-current-obligatory, launcher_shortcut)` and opens `munib-tracker://tracker`; `finish()`. Queues only when `savedInstanceState == null`                                                                                                                               |
| `apps/app/plugins/withExternalCommands.cjs`                                                 | Declares the activity (`exported="false"`, no intent filter, `excludeFromRecents`, `noHistory`, `Theme.Translucent.NoTitleBar`); `shortcutsXml()` now targets it (`action` `app.munibtracker.action.SHORTCUT_MARK_CURRENT`, no `data`); App Actions comment                                                                                                                  |
| `apps/app/modules/munib-focus-lock/android/.../FocusLockOverlay.kt`                         | "I've prayed": App Lock flag read from `munib_external_commands` prefs; off → mark broadcast + tracker; on → `confirmUrl` (unchanged)                                                                                                                                                                                                                                        |
| `apps/app/targets/munib-tracker-focus-action/ShieldActionExtension.swift`                   | Primary button: off → `enqueueMark()` (App Group queue) and the notification routes to `/tracker`; on → unchanged (`/mark-current`). Strict / gentle unlock unchanged                                                                                                                                                                                                        |
| `apps/app/src/lib/external-commands/types.ts`                                               | `ExternalCommandSource` gets `launcher_shortcut` and `focus_lock`                                                                                                                                                                                                                                                                                                            |
| `apps/app/src/lib/focus-lock/payload.ts`, `native.ts`                                       | Comments only                                                                                                                                                                                                                                                                                                                                                                |
| Tests                                                                                       | `plugins/withExternalCommands.test.js` (activity declared once, not exported, no filter; shortcut XML targets it and never the URL), `src/lib/focus-lock/native-shared.sync.test.ts`, `modules/munib-external-commands/native-contract.test.js` (App Lock gate before every queue write, overlay constants equal the module's, source tags exist in `ExternalCommandSource`) |

### Verify on device

**Android phone** (Pixel launcher and at least Samsung One UI; API 26, 30, 34, 36):

1. Clean prebuild. In `android/app/src/main/AndroidManifest.xml`, `MarkCurrentShortcutActivity` is
   present with `exported="false"` and no intent filter. `res/xml/shortcuts.xml` targets it.
2. App Lock off, app killed: long-press the icon → "Mark Salah". No confirm screen. The app opens
   on the tracker, the current Salah is marked once and an Undo toast shows. Repeat with the app in
   the background and in the foreground.
3. Pin the shortcut to the home screen and tap it. Same result.
4. **If the launcher refuses to start it** (error toast or "App isn't installed"), the
   assumption that non-exported shortcut targets work is wrong on that launcher. Fallback: point
   `shortcuts.xml` back at `MainActivity` + `munib-tracker://mark-current` (confirm screen). Record
   which launchers fail.
5. Forgeability: `adb shell am start -n app.munibtracker/expo.modules.munibexternalcommands.MarkCurrentShortcutActivity`
   must fail with a permission / not-exported error (adb's shell uid is not our app).
6. App Lock on: the shortcut opens the PIN screen, then the `/mark-current` confirm screen.
   Nothing is marked before Confirm.
7. Seasonal icons: switch to a seasonal icon (launcher alias) and repeat 2. The shortcut moves
   with the `android.app.shortcuts` meta-data.
8. Assistant "Hey Google, mark my Salah in Munib Tracker" opens the confirm screen (expected).
9. Focus lock overlay, App Lock off: in a window, open a blocked app → "I've prayed". The app
   opens on the tracker, the Salah is marked, the window ends (overlay gone, focus notification
   gone). App Lock on: the PIN screen, then the confirm screen, as before.

**iPhone** (Family Controls build):

1. App Lock off, strict mode: shield → "I've prayed". The blocked app closes and the confirm
   notification arrives. Tapping it opens the tracker (not the confirm screen) with the Salah
   marked; the shield clears once the app has drained the mark.
2. Same, gentle mode: the shield lifts at once; the mark applies the next time the app runs
   (immediately if it's running; check that a running-but-suspended app picks it up on foreground).
3. Same with the confirm notification turned off (Reminders › Salah & adhan): the mark still
   queues and applies when the app is next opened.
4. App Lock on: the notification opens the PIN screen, then the `/mark-current` confirm screen; the
   shield queued nothing.
5. Check the extension's memory and time limits aren't hit (the queue write is a small
   UserDefaults read / write).

**Apple Watch / Wear / TV:** not affected. Confirm that TV prebuild contains neither the activity
(the plugin is phone-only) nor the focus targets.

### Risks I could not rule out by reading

- **Not compiled**, in particular the new activity (Kotlin) and the shield action's use of
  `ExternalCommandQueue`. That depends on apple-targets linking `targets/_shared` into the
  `shield-action` target, which I inferred from `with-xcode-changes.js` calling
  `configureTargetWithGlobalSharedAssets` for every target and from the Watch target already
  using `_shared` types. If it isn't linked, the extension fails to compile.
- **Launcher behaviour.** Launching a non-exported activity from a static shortcut relies on
  `LauncherApps.startShortcut` starting intents as the publisher. AOSP does this, but OEM
  launchers that resolve the intent themselves might not; see step 4 for the fallback.
- **Trampoline theme.** `Theme.Translucent.NoTitleBar` and finishing in `onCreate` should not
  flash. Some OEMs may still show a brief transition.
- **Android overlay.** The broadcast is asynchronous: the app can open and drain before the
  receiver has queued the mark. The queue write broadcasts `COMMANDS_QUEUED`, which triggers a
  second drain in a running app, so the mark should still land within about a second. If
  `munib-external-commands` were ever missing from a build, the broadcast is dropped silently
  (the tracker still opens).
- **iOS notification copy.** The text still reads "Tap to confirm your Salah / Open Munib Tracker
  to mark it…". Opening the app now applies the already-queued mark, so it stays roughly true. I
  didn't add new copy, because it needs 24 locales and `en.json` is being edited concurrently.
- **Strict mode.** "I've prayed" now records the mark in one tap. The shield still only clears
  once the app has applied it (strict) or immediately (gentle), as before.
- **App Actions stay confirming by design.**

---

## 5. Gate everything while App Lock is on, watches included (owner decision)

**Rule:** with App Lock on, no surface may mark a Salah until the user has passed the app's PIN.
With App Lock off, nothing changes. This closes the gaps listed under section 3.

### 5a. Salah reminder "Mark prayed" action (iOS + Android)

- **Design:**
  - `src/notifications/scheduler.ts` builds the `prayer_now` category in
    `registerPrayerNowCategory()`. `setReminderMarkActionOpensApp(on)` re-registers it whenever
    App Lock changes; `AppLockNativeSync` → `syncAppLockToNative` calls it, and it no-ops when
    nothing changed. A locale re-registration (`configureNotifications`) keeps the current choice.
  - While App Lock is on, Mark uses `{ opensAppToForeground: true, isAuthenticationRequired: true }`.
    I checked the installed expo-notifications 58.1.10: `isAuthenticationRequired` is iOS-only. On
    Android, `opensAppToForeground` makes the action an activity PendingIntent
    (`NotificationsService.createNotificationResponseIntent`), so the app opens; on a secure
    keyguard the device unlock comes first.
  - Snooze is unchanged.
  - In `notification-provider.tsx`, while `isAppLockOnNow()` is true the Mark response opens
    `/mark-current` (the confirm screen, behind the PIN gate) instead of `markFromNotification`.
  - The web scheduler gets a no-op `setReminderMarkActionOpensApp`.
- **Tests:**
  - `scheduler.test.ts`: re-registration with the locked options, kept across `configureNotifications`, turned back off, no-op when unchanged.
  - `notification-provider.taps.test.tsx`: off → queues; on → opens `/mark-current` and queues nothing.
  - `app-lock-native.test.ts`: the sync calls it on iOS and Android, not on web or TV; `isAppLockOnNow()`.
- **Verify:**
  1. **iPhone:** App Lock on, then a reminder fires on the Lock Screen → "Mark prayed" asks for
     Face ID / passcode, opens the app at the PIN screen, then the confirm screen. Nothing is
     marked before Confirm. App Lock off → the background mark works as before. Snooze
     unaffected in both cases.
  2. **iPhone, category timing:** a reminder already delivered before App Lock was turned on, then
     tap Mark. Record whether iOS uses the re-registered category (expected: yes, categories are
     looked up at action time).
  3. **Android phone:** same as iPhone; on a secure lock screen the device unlock comes first.
  4. **Android, posted-earlier risk:** a reminder posted before App Lock was turned on keeps the
     broadcast action it was built with. Tapping it runs JS → `isAppLockOnNow()` → opens
     `/mark-current`. Confirm nothing is marked before the PIN and Confirm.
- **Risks:**
  - Before the PIN state has loaded (a cold start straight from the action), `isAppLockOnNow()`
    reads false and the mark is queued. The drain backstop (5d) then holds it until the PIN is
    entered and applies it without the confirm screen.
  - With `opensAppToForeground: false` and the app killed, expo-notifications doesn't deliver the
    response at all (documented upstream). That is unchanged with App Lock off.

### 5b. Android home-screen / lock-screen widget Mark

- **Design:**
  - New `AsyncFunction("isAppLockEnabled")` (Kotlin) and JS `nativeIsAppLockEnabled()`.
  - The headless renderers (`renderNextPrayerWidget`, `renderPrayerScheduleWidget`,
    `renderPrayerProgressWidget`) read the flag and pass `widgetMarkControl(...)`. With the flag
    off, that is the in-app mark broadcast as before; with it on, `markUri` =
    `munib-tracker://mark-current`, an `OPEN_URI` click that opens the app (PIN, then confirm).
  - Defence in depth:
    - `handleWidgetMarkClick` ignores a broadcast-style tap while locked: no fake "done" tick, no
      broadcast, and it redraws every widget.
    - `ExternalCommandReceiver` refuses every mark while the flag is set.
- **Tests:**
  - `allWidgets.test.tsx`: locked render has no `MARK_CURRENT` / `MARK_PRAYER`, only the confirm URI.
  - `androidTaskHandler.runtime.test.ts`: a stale tap is dropped and widgets redraw.
  - `native-contract.test.js`: receiver gate before `append`; the bridge function exists natively.
- **Verify (Android phone, Pixel + Samsung):**
  1. App Lock off: Mark marks in the background as before.
  2. Turn App Lock on: within about 2 s (snapshot sync debounce) every widget's Mark opens the
     app at the PIN, then the confirm screen.
  3. Tap a widget drawn before the switch, if one can be caught: no mark, and the widgets redraw.
  4. Wear marks are refused (5c).
  5. Lock-screen widgets (Android 15+ hub / tablets, `withAndroidLockScreenWidgets`): the compact
     strip / inline surfaces have no Mark; a full card behaves as in step 2.
- **Risks:**
  - The JS flag write (`setAppLockEnabled`) and the widget refresh (snapshot sync) are separate.
    If the refresh runs first, widgets keep the old Mark until the next redraw; the receiver
    still refuses.
  - The receiver refusal also drops focus-lock overlay marks. That is fine: the overlay only
    broadcasts with App Lock off.

### 5c. Apple Watch and Wear OS

- **Design:**
  - **Snapshot:** `WidgetSnapshot.appLocked` (from `useWidgetSnapshotSync`, via `usePinLock`, the
    same "on" rule) and `strings.appLocked` (`widgets.watch.appLocked`, all 24 locales, added
    through the i18n patch workflow under `.apply-patch.lock`; the patch file was deleted). A
    change of App Lock re-syncs and re-pushes the snapshot: the WatchConnectivity application
    context and the Wear DataItem.
  - **Apple Watch:**
    - `WidgetSnapshotPayload.appLocked: Bool?` and `SurfaceStrings.appLocked: String?` are
      optional, so older snapshots still decode.
    - `WatchPrayerModel.appLocked`; `mark(_:)` refuses while it is set.
    - Now page: the Mark button is replaced by a hint.
    - Today page: rows are disabled, with a hint at the top.
  - **Wear OS:**
    - `WearSnapshot.appLocked` / `appLockedMessage`; `DayState.appLocked`.
    - `isMarkable` is false and `markable` is null while locked, so no Mark chip appears on the
      tiles or the app.
    - MainActivity: rows aren't clickable, `mark()` refuses, and a message line shows.
    - The Next Salah and Today tiles show the message as the footer.
  - **Phone (authoritative):**
    - iOS `WatchBridge.enqueueFromWatchMessage` drops every watch command while the App Group
      flag is set.
    - Android `ExternalCommandReceiver` refuses (the Wear listener has already deleted the
      DataItem, so nothing is retried).
    - JS `isRefusedWhileAppLocked` drops `watch` / `wear` marks in the drain. This covers old
      native builds and items queued before the update.
- **Tests:**
  - `use-widget-snapshot-sync.test.ts`: `appLocked` for on / off / no PIN / not loaded; a toggle re-syncs and re-pushes Wear.
  - `buildWidgetSnapshot.test.ts`: the flag and string are in the JSON.
  - `use-external-command-processor.test.ts`: watch / wear marks are refused when on and applied when off.
  - `native-contract.test.js`: both watches decode the field and gate Mark; the phone gates.
- **Verify:**
  1. **Apple Watch:** App Lock on (phone), then the watch app updates within the application
     context push. The Now page shows "Open Munib Tracker on your phone to mark" instead of Mark;
     Today rows can't be marked. App Lock off → Mark returns.
  2. **Apple Watch, stale flag:** put the phone in airplane mode, turn App Lock on, mark on the
     watch (old snapshot), then reconnect. The phone drops it; the watch's optimistic tick clears
     after the 120 s echo grace.
  3. Complications: unchanged (no marking).
  4. **Wear OS:** the same on the app, the Next Salah tile and the Today tile (no Mark chip,
     footer message); a stale-snapshot mark is refused by the phone; the message is translated
     (check ar / ur).
  5. Turn App Lock off: Mark returns on both watches after the next snapshot push.
- **Risks:**
  - The watch only learns the flag when a snapshot arrives. Until then it offers Mark, and the
    phone refuses it silently. The watch shows "Sent to your phone" and the tick disappears
    later, with no explicit "refused" message.
  - A Wear mark queued offline before App Lock was turned on is refused when it arrives.
  - A refused mark is lost by design: the user marks in the app.
  - Not compiled: the Swift `if markable != nil, model.appLocked, …` view branch; the Kotlin
    `DayState` default parameter; the tile `when` branches.

### 5d. JS drain backstop (all paths, old native builds too)

- **Design** (`useExternalCommandProcessor`):
  - `shouldHoldExternalCommands` holds the native queue (no drain) in these cases:
    - until the PIN state has loaded;
    - with App Lock on, while the PIN gate is up (`deferActionsUntilPinUnlock`);
    - with App Lock on, while the app isn't in the foreground. The PIN re-locks on the next
      foreground, so a background drain would apply a mark nobody unlocked for.
  - Held commands stay in the durable native queue, so a kill before unlock loses nothing. They
    are applied once the hold lifts, judged as of their `enqueuedAt`.
  - Foreground no longer drains directly from the AppState listener. It sets state, and the drain
    effect runs after the render in which the PIN provider's lock decision for the same event has
    landed. Otherwise a direct drain could beat the lock.
  - With App Lock on, a command the handler defers is re-enqueued natively (stamp kept) instead of
    being parked in memory.
  - `open-route` commands are held too and navigate after unlock. They used to navigate under the
    PIN gate; the end state is the same.
  - App Lock off: the only difference is that the first drain waits for the PIN state to load
    (milliseconds). Otherwise unchanged; all earlier tests pass as written.
- **Tests:** `use-external-command-processor.test.ts`:
  - no drain while the gate is up, then the held mark applies after unlock;
  - background hold, and drain on return;
  - no drain when the lock engages in the same foreground event;
  - deferred → re-enqueued natively;
  - App Lock off keeps the in-memory path;
  - `shouldHoldExternalCommands` / `isRefusedWhileAppLocked` truth tables.
- **Verify** (both phones, App Lock on, lock timeout "Immediately", then "After 1 minute"):
  1. Widget / Siri / notification mark with the app in the background → bring the app forward →
     PIN screen → nothing marked yet → enter the PIN → the mark applies once, with the toast and
     Undo, for the right Salah.
  2. Same, but kill the app before entering the PIN, relaunch, enter the PIN → the mark still
     applies (held in the native queue).
  3. With the timeout "After 1 minute": leave for 10 s and come back → no PIN, queued marks apply
     at once.
- **Risks:**
  - The same-event ordering relies on React batching both AppState listeners' state updates into
    one render (automatic batching). If a future React or RN change split them, a foreground
    drain could run one render before the lock.
  - On iOS, `AppState.currentState` can be `inactive` at a cold launch: with App Lock on the drain
    then waits for the first `active` event (expected; nothing is lost).
