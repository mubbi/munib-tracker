import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The App Group contract (plan / state / selection keys, Codable models) is
 * compiled separately into the module pod and each focus-lock extension, so the
 * four copies of FocusLockShared.swift must stay byte-identical.
 */
const APP_ROOT = join(__dirname, "../../..");
const COPIES = [
  "modules/munib-focus-lock/ios/FocusLockShared.swift",
  "targets/munib-tracker-focus-monitor/FocusLockShared.swift",
  "targets/munib-tracker-focus-shield/FocusLockShared.swift",
  "targets/munib-tracker-focus-action/FocusLockShared.swift",
];

describe("FocusLockShared.swift", () => {
  const [source, ...copies] = COPIES.map((p) =>
    readFileSync(join(APP_ROOT, p), "utf8").replaceAll("\r\n", "\n"),
  );

  it.each(COPIES.slice(1).map((p, i) => [p, i] as const))("%s matches the module copy", (_p, i) => {
    expect(copies[i]).toBe(source);
  });

  it("uses the shared widget App Group and the deep link the shield posts", () => {
    expect(source).toContain('static let appGroup = "group.app.munibtracker.widgets"');
    const action = readFileSync(
      join(APP_ROOT, "targets/munib-tracker-focus-action/ShieldActionExtension.swift"),
      "utf8",
    );
    // App Lock on → confirm screen; off → the mark is queued and the tracker opens.
    expect(action).toContain('markQueued ? "/tracker" : "/mark-current"');
  });

  it("queues 'I've prayed' on the App Group queue only while App Lock is off", () => {
    const action = readFileSync(
      join(APP_ROOT, "targets/munib-tracker-focus-action/ShieldActionExtension.swift"),
      "utf8",
    ).replaceAll("\r\n", "\n");
    expect(action).toContain("let queued = !ExternalCommandQueue.isAppLockEnabled()");
    expect(action).toContain("if queued { enqueueMark() }");
    expect(action).toContain('"type": "mark-current-obligatory", "source": "focus_lock"');
    expect(action).toContain("ExternalCommandQueue.appendCommandJson(json)");
    // The extension needs the App Group to reach the queue.
    const config = readFileSync(
      join(APP_ROOT, "targets/munib-tracker-focus-action/expo-target.config.js"),
      "utf8",
    );
    expect(config).toContain('"com.apple.security.application-groups"');
  });

  it("appends the estimate note per window on the confirmation and ongoing notification (D79)", () => {
    const read = (path: string) =>
      readFileSync(join(APP_ROOT, path), "utf8").replaceAll("\r\n", "\n");
    // Optional on both sides, so plans saved by older builds still decode.
    expect(source).toContain("var estimated: Bool? = nil");
    expect(source).toContain("var estimatedNote: String? = nil");
    expect(source).toContain("guard window?.estimated == true, let note = estimatedNote");
    const module = read("modules/munib-focus-lock/ios/MunibFocusLockModule.swift");
    expect(module).toContain("@Field var estimated: Bool = false");
    expect(module).toContain('@Field var estimatedNote: String = ""');
    expect(module).toContain("estimated: w.estimated ? true : nil");
    const action = read("targets/munib-tracker-focus-action/ShieldActionExtension.swift");
    expect(action).toContain("postConfirm(plan.config, window: active, markQueued: queued)");
    expect(action).toContain(
      "content.body = config.labels.withEstimateNote(config.labels.confirmBody, for: window)",
    );

    const android = "modules/munib-focus-lock/android/src/main/java/expo/modules/munibfocuslock/";
    const store = read(`${android}FocusLockStore.kt`);
    expect(store).toContain("val estimated: Boolean = false");
    expect(store).toContain('o.optBoolean("estimated", false)');
    expect(read(`${android}MunibFocusLockModule.kt`)).toContain(
      'estimated = w["estimated"] as? Boolean ?: false',
    );
    const service = read(`${android}FocusLockService.kt`);
    expect(service).toContain(".setContentText(ongoingBody(labels))");
    expect(service).toContain('labels?.optString("estimatedNote")');
  });
});
