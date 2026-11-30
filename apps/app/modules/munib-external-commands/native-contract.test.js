const fs = require("node:fs");
const path = require("node:path");

/**
 * The Swift / Kotlin behind the external-command queue and App Lock can't be
 * compiled in Jest (and the native changes below were written without a build:
 * see docs/engineering-audit/NATIVE_CHANGES_UNTESTED.md). These checks guard the
 * cross-language contracts — shared keys, every mark path gated by App Lock,
 * FLAG_SECURE on the UI thread — so a later edit can't silently drop one.
 */
const APP = path.join(__dirname, "../..");
const read = (rel) => fs.readFileSync(path.join(APP, rel), "utf8");

const KOTLIN_DIR =
  "modules/munib-external-commands/android/src/main/java/expo/modules/munibexternalcommands";
const kotlinModule = read(`${KOTLIN_DIR}/MunibExternalCommandsModule.kt`);
const ongoing = read(`${KOTLIN_DIR}/OngoingSalahNotification.kt`);
const swiftQueue = read("targets/_shared/ExternalCommandQueue.swift");
const appIntents = read("targets/munib-tracker-intents/_shared/MunibAppIntents.swift");
const widgetDesign = read("targets/_shared/WidgetDesign.swift");
const prayerWidgets = read("targets/munib-tracker-widgets/PrayerWidgets.swift");
const liveActivity = read("targets/munib-tracker-widgets/PrayerLiveActivity.swift");
const liveActivityIntents = read(
  "targets/munib-tracker-widgets/_shared/PrayerLiveActivityIntents.swift",
);
const config = read("src/lib/appSurfaces/config.ts");
const bridge = read("src/lib/external-commands/native-bridge.ts");
const shortcutActivity = read(`${KOTLIN_DIR}/MarkCurrentShortcutActivity.kt`);
const focusOverlay = read(
  "modules/munib-focus-lock/android/src/main/java/expo/modules/munibfocuslock/FocusLockOverlay.kt",
);
const shieldAction = read("targets/munib-tracker-focus-action/ShieldActionExtension.swift");
const commandTypes = read("src/lib/external-commands/types.ts");

/** The value of `const val NAME = "…"` in Kotlin source. */
const kotlinConst = (source, name) =>
  source.match(new RegExp(`const val ${name} = "([^"]+)"`))?.[1];

/** Source of `struct <name> … perform() … {…}` up to the next top-level declaration. */
function structBody(source, name) {
  const start = source.indexOf(`struct ${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = source.slice(start + 1);
  const end = rest.search(/\n(?:struct|enum|private func|@available|\/\/ MARK:|#if|#endif)\b/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("enqueuedAt stamp (MOB-Q-1)", () => {
  it("iOS stamps every queued command in appendCommandJson", () => {
    expect(swiftQueue).toContain("array.append(stampedWithEnqueuedAt(json))");
    expect(swiftQueue).toMatch(/object\["enqueuedAt"\] == nil/);
  });

  it("Android stamps every queued command in ExternalCommandQueue.append", () => {
    expect(kotlinModule).toContain('const val KEY_ENQUEUED_AT = "enqueuedAt"');
    const append = kotlinModule.slice(kotlinModule.indexOf("fun append("));
    expect(append.indexOf("payload.put(KEY_ENQUEUED_AT, System.currentTimeMillis())")).toBeLessThan(
      append.indexOf("array.put(payload.toString())"),
    );
  });

  it("all iOS enqueue sites go through ExternalCommandQueue.appendCommandJson", () => {
    // A direct UserDefaults write would skip the stamp.
    for (const source of [appIntents, widgetDesign, liveActivityIntents]) {
      expect(source).not.toMatch(/forKey:\s*"pending_commands_v1"/);
      expect(source).not.toMatch(/ExternalCommandQueue\.key\b/);
    }
  });
});

describe("App Lock mirror (MOB-SEC-15)", () => {
  it("uses one key in JS, Swift and Kotlin", () => {
    const key = config.match(/APP_LOCK_FLAG_KEY = "([^"]+)"/)?.[1];
    expect(key).toBe("app_lock_enabled_v1");
    expect(swiftQueue).toContain(`static let appLockKey = "${key}"`);
    expect(kotlinModule).toContain(`const val KEY_APP_LOCK = "${key}"`);
  });

  it.each([
    [appIntents, "MarkCurrentSalahIntent"],
    [appIntents, "MarkSalahIntent"],
    [widgetDesign, "MarkCurrentSalahWidgetIntent"],
    [widgetDesign, "MarkNamedSalahIntent"],
    [liveActivityIntents, "MarkSalahLiveActivityIntent"],
  ])("%#: %s checks App Lock before it queues a mark", (source, name) => {
    const body = structBody(source, name);
    const gate = body.indexOf("ExternalCommandQueue.isAppLockEnabled()");
    expect(gate).toBeGreaterThanOrEqual(0);
    const writes = ["appendCommandJson", "enqueue(", "enqueueMarkPrayer("]
      .map((call) => body.indexOf(call))
      .filter((index) => index >= 0);
    expect(writes.length).toBeGreaterThan(0);
    expect(gate).toBeLessThan(Math.min(...writes));
  });

  it("widget and Live Activity views drop the in-place Mark while App Lock is on", () => {
    expect(widgetDesign).toMatch(
      /if showMark, let markLabel, !ExternalCommandQueue\.isAppLockEnabled\(\), #available/,
    );
    expect(prayerWidgets).toMatch(
      /!ExternalCommandQueue\.isAppLockEnabled\(\), #available\(iOS 17\.0, \*\) \{\s*Button\(intent: MarkNamedSalahIntent/,
    );
    expect(liveActivity).toContain(
      "if state.canMarkInPlace, !ExternalCommandQueue.isAppLockEnabled() {",
    );
  });

  it("Android ongoing notification opens the app instead of marking while App Lock is on", () => {
    expect(ongoing).toContain(
      'state.phase == "markSalah" && !ExternalCommandQueue.isAppLockEnabled(context)',
    );
    const mark = ongoing.slice(ongoing.indexOf("fun markFromNotification("));
    expect(mark.indexOf("isAppLockEnabled(context)")).toBeLessThan(
      mark.indexOf("ExternalCommandQueue.append("),
    );
  });
});

describe("FLAG_SECURE (MOB-SEC-9)", () => {
  it("sets / clears it on the current activity's window on the UI thread", () => {
    const fn = kotlinModule.slice(kotlinModule.indexOf('AsyncFunction("setSecureWindow")'));
    const block = fn.slice(0, fn.indexOf("}.runOnQueue(Queues.MAIN)") + 25);
    expect(block).toContain("appContext.currentActivity?.window");
    expect(block).toContain("addFlags(WindowManager.LayoutParams.FLAG_SECURE)");
    expect(block).toContain("clearFlags(WindowManager.LayoutParams.FLAG_SECURE)");
    expect(block).toContain(".runOnQueue(Queues.MAIN)");
    expect(kotlinModule).toContain("import android.view.WindowManager");
    expect(kotlinModule).toContain("import expo.modules.kotlin.functions.Queues");
  });

  it("every App Lock native function the JS bridge calls exists in the Android module", () => {
    for (const name of ["setSecureWindow", "setAppLockEnabled"]) {
      expect(bridge).toContain(`callNative("${name}"`);
      expect(kotlinModule).toContain(`AsyncFunction("${name}")`);
    }
  });
});

describe("one-tap marks from the app's own callers (no URL confirm screen)", () => {
  it("the launcher shortcut trampoline queues only while App Lock is off", () => {
    const gate = shortcutActivity.indexOf("ExternalCommandQueue.isAppLockEnabled(this)");
    const write = shortcutActivity.indexOf("ExternalCommandQueue.append(");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(write);
    expect(kotlinConst(shortcutActivity, "SOURCE")).toBe("launcher_shortcut");
    expect(kotlinConst(shortcutActivity, "CONFIRM_LINK")).toBe("munib-tracker://mark-current");
    expect(kotlinConst(shortcutActivity, "TRACKER_LINK")).toBe("munib-tracker://tracker");
    expect(shortcutActivity).toContain("if (savedInstanceState == null)");
  });

  it("the focus-lock overlay reaches the queue through the in-app mark broadcast", () => {
    expect(kotlinConst(focusOverlay, "ACTION_MARK_CURRENT")).toBe(
      kotlinConst(kotlinModule, "ACTION_MARK_CURRENT"),
    );
    expect(kotlinConst(focusOverlay, "EXTERNAL_COMMANDS_PREFS")).toBe(
      kotlinConst(kotlinModule, "PREFS_NAME"),
    );
    expect(kotlinConst(focusOverlay, "APP_LOCK_KEY")).toBe(
      kotlinConst(kotlinModule, "KEY_APP_LOCK"),
    );
    expect(kotlinConst(focusOverlay, "SOURCE_FOCUS_LOCK")).toBe("focus_lock");
    // Package-scoped broadcast to the non-exported receiver, which keeps the source.
    expect(focusOverlay).toContain(".setPackage(context.packageName)");
    expect(kotlinModule).toContain(
      '.put("source", intent.getStringExtra("source") ?: "assistant")',
    );
    const click = focusOverlay.slice(focusOverlay.indexOf("prayed.setOnClickListener"));
    expect(click.indexOf("isAppLockEnabled()")).toBeLessThan(click.indexOf("queueMarkCurrent()"));
  });

  it("the iOS shield action checks App Lock before it queues", () => {
    const gate = shieldAction.indexOf("!ExternalCommandQueue.isAppLockEnabled()");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(shieldAction.indexOf("if queued { enqueueMark() }"));
  });

  it("every native source tag is a known ExternalCommandSource", () => {
    for (const source of [
      "launcher_shortcut",
      "focus_lock",
      "ongoing",
      "live_activity",
      "widget",
    ]) {
      expect(commandTypes).toContain(`| "${source}"`);
    }
  });
});

describe("App Lock gates every remaining mark path (owner decision: gate everything)", () => {
  const iosModule = read("modules/munib-external-commands/ios/MunibExternalCommandsModule.swift");
  const snapshotStore = read("targets/_shared/WidgetSnapshotStore.swift");
  const watchApp = read("targets/munib-tracker-watch/MunibWatchApp.swift");
  const watchNow = read("targets/munib-tracker-watch/WatchNowView.swift");
  const watchToday = read("targets/munib-tracker-watch/WatchTodayView.swift");
  const WEAR = "plugins/wear-os/src/main/java/expo/modules/munibwear";
  const wearSnapshot = read(`${WEAR}/WearSnapshot.kt`);
  const wearMain = read(`${WEAR}/MainActivity.kt`);
  const snapshotTypes = read("src/lib/appSurfaces/widgets/types.ts");

  it("Android ExternalCommandReceiver refuses to queue a mark while App Lock is on", () => {
    const receiver = kotlinModule.slice(kotlinModule.indexOf("class ExternalCommandReceiver"));
    const gate = receiver.indexOf("if (ExternalCommandQueue.isAppLockEnabled(context)) return");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(receiver.indexOf("ExternalCommandQueue.append(context, payload)"));
  });

  it("the iOS watch bridge drops watch marks while App Lock is on", () => {
    const fn = iosModule.slice(iosModule.indexOf("private func enqueueFromWatchMessage"));
    const gate = fn.indexOf("if ExternalCommandQueue.isAppLockEnabled() { return }");
    expect(gate).toBeGreaterThanOrEqual(0);
    expect(gate).toBeLessThan(fn.indexOf("ExternalCommandQueue.appendCommandJson"));
  });

  it("the headless widget renderer can read the flag", () => {
    expect(bridge).toContain('callNative("isAppLockEnabled"');
    expect(kotlinModule).toContain('AsyncFunction("isAppLockEnabled")');
  });

  it("the snapshot's appLocked flag + string are decoded by both watches", () => {
    expect(snapshotTypes).toMatch(/\n {2}appLocked: boolean;/);
    expect(snapshotTypes).toContain('appLocked: t("widgets.watch.appLocked"');
    expect(snapshotStore).toContain("let appLocked: Bool?");
    expect(snapshotStore).toContain("let appLocked: String?");
    expect(wearSnapshot).toContain('root.optBoolean("appLocked", false)');
    expect(wearSnapshot).toContain('str("appLocked",');
  });

  it("Apple Watch offers no Mark while App Lock is on", () => {
    expect(watchApp).toContain(
      "guard row.state == .due, localMarks[row.id] == nil, !appLocked else { return }",
    );
    expect(watchNow).toContain("if markable != nil, model.appLocked, !isLuminanceReduced {");
    expect(watchToday).toContain(".disabled(row.state != .due || model.appLocked)");
  });

  it("Wear OS offers no Mark while App Lock is on", () => {
    expect(wearSnapshot).toContain("!stale && !appLocked && rows.any");
    expect(wearSnapshot).toContain("!stale && !snapshot.appLocked && currentIdx >= 0");
    expect(wearSnapshot).toContain("appLocked = snapshot.appLocked,");
    expect(wearMain).toContain("if (snapshot?.appLocked == true) return");
    expect(wearMain).toContain("state.phase == RowPhase.BEGUN_PENDING && !snap.appLocked");
  });
});
