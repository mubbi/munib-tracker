import Foundation

/// App Group queue for external commands (Siri intents, watch, assistant).
/// Also compiled into the `munib-external-commands` pod via a symlink in
/// `modules/munib-external-commands/ios/`.
enum ExternalCommandQueue {
  static let appGroup = "group.app.munibtracker.widgets"
  static let key = "pending_commands_v1"
  /// Hard cap on queued commands (oldest dropped). The watch app does not append here:
  /// its marks go to the phone over WatchConnectivity (`WatchPrayerModel.mark`).
  static let maxQueued = 32
  /// Darwin (cross-process) notification posted after every queue write so a
  /// running app instance drains immediately (Siri extension, widget buttons,
  /// watch bridge). Observed by `MunibExternalCommandsModule`.
  static let changedDarwinNotification = "app.munibtracker.commands.changed"

  /// App Lock (in-app PIN) on/off, mirrored by JS (`syncAppLockToNative`,
  /// ExtensionStorage `setInt` 1 / 0). Read by the mark intents and widget views
  /// (MOB-SEC-15). UNTESTED ON DEVICE — see docs/NATIVE_SURFACES.md#untested-native-changes--device-qa-before-release.
  static let appLockKey = "app_lock_enabled_v1"

  /// True when App Lock is on: mark intents then don't mutate in the background
  /// (the user opens the app, which asks for the PIN). Missing key = off.
  static func isAppLockEnabled() -> Bool {
    UserDefaults(suiteName: appGroup)?.bool(forKey: appLockKey) ?? false
  }

  /// The queue is a JSON array of JSON-encoded command strings (`drainAll` reads `[String]`).
  static func appendCommandJson(_ json: String) {
    defer { notifyChanged() }
    var array = readArray() ?? []  // unreadable queue: start over rather than drop this command
    array.append(stampedWithEnqueuedAt(json))
    if array.count > maxQueued { array = Array(array.suffix(maxQueued)) }
    if let out = try? JSONSerialization.data(withJSONObject: array),
       let str = String(data: out, encoding: .utf8) {
      writeRaw(str)
    }
  }

  static func drainAll() -> [String] {
    let array = readArray() ?? []
    writeRaw("[]")
    return array
  }

  /// MOB-Q-1: adds `enqueuedAt` (epoch ms) so JS judges a mark as of the tap, not
  /// the drain. Keeps a stamp the payload already has; returns the input untouched
  /// when it isn't a JSON object, so a command is never dropped here. JS ignores a
  /// missing, future or > 7-day-old stamp. UNTESTED ON DEVICE (not compiled).
  static func stampedWithEnqueuedAt(_ json: String, at date: Date = Date()) -> String {
    guard let data = json.data(using: .utf8),
          var object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      return json
    }
    if object["enqueuedAt"] == nil {
      object["enqueuedAt"] = NSNumber(value: Int64((date.timeIntervalSince1970 * 1000).rounded()))
    }
    guard let out = try? JSONSerialization.data(withJSONObject: object),
          let stamped = String(data: out, encoding: .utf8) else {
      return json
    }
    return stamped
  }

  /// Read without draining: widgets and Siri show queued marks as done before the app applies them.
  static func peekAll() -> [String] {
    readArray() ?? []
  }

  private static func readArray() -> [String]? {
    guard let data = readRaw().data(using: .utf8) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String]
  }

  /// Local calendar date (yyyy-MM-dd) for `mark-prayer` commands. Must match
  /// the JS tracker's local "today" — `ISO8601DateFormatter` defaults to UTC,
  /// which flips the date around midnight in non-UTC timezones.
  static func localDateString(_ date: Date = Date()) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withFullDate]
    formatter.timeZone = .current
    return String(formatter.string(from: date).prefix(10))
  }

  private static func notifyChanged() {
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName(changedDarwinNotification as CFString),
      nil,
      nil,
      true
    )
  }

  private static func readRaw() -> String {
    UserDefaults(suiteName: appGroup)?.string(forKey: key) ?? "[]"
  }

  private static func writeRaw(_ value: String) {
    UserDefaults(suiteName: appGroup)?.set(value, forKey: key)
  }
}
