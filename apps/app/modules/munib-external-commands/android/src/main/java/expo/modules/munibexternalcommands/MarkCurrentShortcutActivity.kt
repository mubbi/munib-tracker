package expo.modules.munibexternalcommands

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import org.json.JSONObject

/**
 * Target of the static launcher shortcut "Mark Salah" (`res/xml/shortcuts.xml`,
 * written by `plugins/withExternalCommands.cjs`). UNTESTED ON DEVICE (not compiled).
 *
 * Declared `exported="false"` with no intent filter: other apps and web pages
 * can't start it. The launcher can, because a shortcut's intent is started on the
 * publishing app's behalf (`LauncherApps.startShortcut`). It writes the private
 * command queue (stamped `enqueuedAt`, source `launcher_shortcut`) and opens the
 * tracker, where the drain applies the mark — no confirm screen, since nothing
 * outside the app can reach this path. With App Lock on it queues nothing and
 * opens the `/mark-current` confirm screen instead (PIN first), as before.
 * Translucent, no history, excluded from recents; it finishes in `onCreate`.
 */
class MarkCurrentShortcutActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Not on a re-creation (e.g. rotation before finish): queue once per tap.
    if (savedInstanceState == null) {
      val link = if (ExternalCommandQueue.isAppLockEnabled(this)) {
        CONFIRM_LINK
      } else {
        ExternalCommandQueue.append(
          this,
          JSONObject().put("type", "mark-current-obligatory").put("source", SOURCE),
        )
        TRACKER_LINK
      }
      try {
        startActivity(
          Intent(Intent.ACTION_VIEW, Uri.parse(link))
            .setPackage(packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      } catch (_: Exception) {
        /* No deep-link handler (should not happen): the mark stays queued. */
      }
    }
    finish()
  }

  companion object {
    const val ACTION = "app.munibtracker.action.SHORTCUT_MARK_CURRENT"
    private const val SOURCE = "launcher_shortcut"
    private const val TRACKER_LINK = "munib-tracker://tracker"
    private const val CONFIRM_LINK = "munib-tracker://mark-current"
  }
}
