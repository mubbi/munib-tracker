import Foundation
import ManagedSettings
import UserNotifications

/// NF-3.13 shield buttons. A shield can't open the containing app, so the
/// primary button queues the mark on the App Group queue (App Lock off) and posts
/// a local "Tap to confirm your Salah" notification that opens the app; the
/// drained mark ends the window (JS → `endWindowNow`). With App Lock on it only
/// posts the notification, which deep-links to the `/mark-current` confirm screen. Gentle mode also lifts the shield right away (iOS
/// has no press-and-hold on a shield). The secondary button is the counted
/// emergency unlock.
class ShieldActionExtension: ShieldActionDelegate {
  override func handle(
    action: ShieldAction,
    for application: ApplicationToken,
    completionHandler: @escaping (ShieldActionResponse) -> Void
  ) {
    respond(to: action, completionHandler)
  }

  override func handle(
    action: ShieldAction,
    for webDomain: WebDomainToken,
    completionHandler: @escaping (ShieldActionResponse) -> Void
  ) {
    respond(to: action, completionHandler)
  }

  override func handle(
    action: ShieldAction,
    for category: ActivityCategoryToken,
    completionHandler: @escaping (ShieldActionResponse) -> Void
  ) {
    respond(to: action, completionHandler)
  }

  private func respond(to action: ShieldAction, _ done: @escaping (ShieldActionResponse) -> Void) {
    guard let plan = FocusLockShared.loadPlan() else {
      done(.close)
      return
    }
    let active = FocusLockShared.activeWindow()
    switch action {
    case .primaryButtonPressed:
      // UNTESTED ON DEVICE (not compiled). App Lock off: "I've prayed" queues the
      // mark itself on the private App Group queue (stamped, source `focus_lock`),
      // so the notification only opens the tracker, where the drain applies it and
      // ends the window. App Lock on: unchanged — the notification opens the
      // `/mark-current` confirm screen behind the PIN; nothing is marked here.
      let queued = !ExternalCommandQueue.isAppLockEnabled()
      if queued { enqueueMark() }
      if plan.config.confirmNotification {
        postConfirm(plan.config, window: active, markQueued: queued)
      }
      if plan.config.unlockMode == "gentle", let window = active {
        unlock(window.id)
        done(.defer)
      } else {
        done(.close)
      }
    case .secondaryButtonPressed:
      if let window = active, FocusLockShared.emergencyLeft() > 0 {
        FocusLockShared.recordEmergency()
        unlock(window.id)
        done(.defer)
      } else {
        done(.close)
      }
    @unknown default:
      done(.close)
    }
  }

  private func unlock(_ windowId: String) {
    FocusLockShared.markEnded(windowId)
    FocusLockShared.clearShield()
  }

  /// Same queue + command shape as the widget / Siri marks (`ExternalCommandQueue`
  /// stamps `enqueuedAt`, so the drain marks the Salah running at this tap).
  private func enqueueMark() {
    let payload: [String: Any] = ["type": "mark-current-obligatory", "source": "focus_lock"]
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let json = String(data: data, encoding: .utf8) {
      ExternalCommandQueue.appendCommandJson(json)
    }
  }

  /// Generic, lock-screen-safe text (no app names, no state). Tapping it opens the
  /// app: the tracker when the mark is already queued, else the confirm screen.
  /// UNTESTED ON DEVICE: a window on an estimated adhan time (polar regions)
  /// appends "Based on an estimated Salah time." to the body.
  private func postConfirm(_ config: FocusLockConfig, window: FocusLockWindow?, markQueued: Bool) {
    let content = UNMutableNotificationContent()
    content.title = config.labels.confirmTitle
    content.body = config.labels.withEstimateNote(config.labels.confirmBody, for: window)
    content.sound = .default
    // expo-notifications reads `data` from userInfo["body"]; the provider routes `data.route`.
    let route: String = markQueued ? "/tracker" : "/mark-current"
    let url: String = markQueued ? "munib-tracker://tracker" : config.confirmUrl
    content.userInfo = ["body": ["route": route], "url": url]
    let request = UNNotificationRequest(
      identifier: FocusLockShared.confirmNotificationId,
      content: content,
      trigger: nil
    )
    UNUserNotificationCenter.current().add(request)
  }
}
