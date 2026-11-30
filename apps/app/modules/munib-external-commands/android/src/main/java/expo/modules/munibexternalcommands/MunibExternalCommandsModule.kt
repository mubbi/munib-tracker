package expo.modules.munibexternalcommands

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.view.WindowManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject

internal object ExternalCommandQueue {
  const val PREFS_NAME = "munib_external_commands"
  const val QUEUE_KEY = "pending_commands_v1"
  const val ACTION_MARK_CURRENT = "app.munibtracker.action.MARK_CURRENT"
  const val ACTION_MARK_PRAYER = "app.munibtracker.action.MARK_PRAYER"
  const val ACTION_COMMANDS_QUEUED = "app.munibtracker.action.COMMANDS_QUEUED"
  const val EXTRA_PRAYER_ID = "prayerId"
  const val EXTRA_DATE = "date"
  /** MOB-Q-1: epoch ms the command was queued (JS judges the mark as of the tap). */
  const val KEY_ENQUEUED_AT = "enqueuedAt"
  /** MOB-SEC-15: App Lock on/off, mirrored by JS (`setAppLockEnabled`). Same prefs file. */
  const val KEY_APP_LOCK = "app_lock_enabled_v1"
  private const val MAX_QUEUE = 32

  // append (receiver, main thread) and drain (module queue) read-modify-write the
  // same pref; synchronize so a mark landing mid-drain isn't lost.
  // UNTESTED ON DEVICE (not compiled): the enqueuedAt stamp below.
  @Synchronized
  fun append(context: Context, payload: JSONObject) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(QUEUE_KEY, "[]") ?: "[]"
    val array = try {
      JSONArray(raw)
    } catch (_: Exception) {
      JSONArray()
    }
    // Every enqueue site (receiver, ongoing notification, JS enqueueCommand) passes
    // through here; keep a stamp the payload already carries.
    if (!payload.has(KEY_ENQUEUED_AT)) {
      payload.put(KEY_ENQUEUED_AT, System.currentTimeMillis())
    }
    array.put(payload.toString())
    val trimmed = if (array.length() > MAX_QUEUE) {
      JSONArray().apply {
        for (i in array.length() - MAX_QUEUE until array.length()) {
          put(array.get(i))
        }
      }
    } else {
      array
    }
    prefs.edit().putString(QUEUE_KEY, trimmed.toString()).apply()
    notifyQueued(context)
  }

  /** True when App Lock is on (mirrored by JS; missing = off). UNTESTED ON DEVICE. */
  fun isAppLockEnabled(context: Context): Boolean =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_APP_LOCK, false)

  fun setAppLockEnabled(context: Context, enabled: Boolean) {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(KEY_APP_LOCK, enabled)
      .apply()
  }

  fun notifyQueued(context: Context) {
    val intent = Intent(ACTION_COMMANDS_QUEUED).setPackage(context.packageName)
    context.sendBroadcast(intent)
  }

  /** Read without draining (widgets show queued marks as done before the app applies them). */
  @Synchronized
  fun peek(prefs: SharedPreferences): List<String> {
    val raw = prefs.getString(QUEUE_KEY, "[]") ?: "[]"
    return try {
      val array = JSONArray(raw)
      buildList {
        for (i in 0 until array.length()) {
          add(array.getString(i))
        }
      }
    } catch (_: Exception) {
      emptyList()
    }
  }

  @Synchronized
  fun drain(prefs: SharedPreferences): List<String> {
    val raw = prefs.getString(QUEUE_KEY, "[]") ?: "[]"
    prefs.edit().putString(QUEUE_KEY, "[]").apply()
    return try {
      val array = JSONArray(raw)
      buildList {
        for (i in 0 until array.length()) {
          add(array.getString(i))
        }
      }
    } catch (_: Exception) {
      emptyList()
    }
  }
}

class MunibExternalCommandsModule : Module() {
  private var commandsQueuedReceiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("MunibExternalCommands")

    Events("onCommandsAvailable")

    OnCreate {
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
          sendEvent("onCommandsAvailable")
        }
      }
      commandsQueuedReceiver = receiver
      val reactContext = appContext.reactContext ?: return@OnCreate
      ContextCompat.registerReceiver(
        reactContext,
        receiver,
        IntentFilter(ExternalCommandQueue.ACTION_COMMANDS_QUEUED),
        ContextCompat.RECEIVER_NOT_EXPORTED,
      )
    }

    OnDestroy {
      val receiver = commandsQueuedReceiver ?: return@OnDestroy
      commandsQueuedReceiver = null
      try {
        appContext.reactContext?.unregisterReceiver(receiver)
      } catch (_: Exception) {
        /* already unregistered */
      }
    }

    AsyncFunction("enqueueCommand") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction
      try {
        ExternalCommandQueue.append(context, JSONObject(json))
        // Direct emit in case the broadcast receiver is not registered yet.
        sendEvent("onCommandsAvailable")
      } catch (_: Exception) {
        /* malformed payload */
      }
    }

    AsyncFunction("drainCommands") {
      val prefs = appContext.reactContext?.getSharedPreferences(
        ExternalCommandQueue.PREFS_NAME,
        Context.MODE_PRIVATE,
      ) ?: return@AsyncFunction emptyList<String>()
      ExternalCommandQueue.drain(prefs)
    }

    AsyncFunction("peekCommands") {
      val prefs = appContext.reactContext?.getSharedPreferences(
        ExternalCommandQueue.PREFS_NAME,
        Context.MODE_PRIVATE,
      ) ?: return@AsyncFunction emptyList<String>()
      ExternalCommandQueue.peek(prefs)
    }

    AsyncFunction("scheduleWidgetRefresh") { timesMs: List<Double> ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      WidgetRefreshScheduler.schedule(context, timesMs.map { it.toLong() })
      null
    }

    // Widgets cannot fire arbitrary broadcasts from react-native-android-widget's
    // clickAction (only OPEN_APP/OPEN_URI are handled natively there); this thin
    // helper lets the widget's headless click task re-send the same
    // ACTION_MARK_CURRENT / ACTION_MARK_PRAYER broadcast that Assistant/App Actions
    // use, so it is handled by the existing ExternalCommandReceiver.
    AsyncFunction("sendWidgetMarkBroadcast") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction
      try {
        val payload = JSONObject(json)
        val isMarkPrayer = payload.optString("type") == "mark-prayer"
        val action = if (isMarkPrayer) {
          ExternalCommandQueue.ACTION_MARK_PRAYER
        } else {
          ExternalCommandQueue.ACTION_MARK_CURRENT
        }
        val intent = Intent(action)
          .setPackage(context.packageName)
          .putExtra("source", payload.optString("source", "widget"))
        if (isMarkPrayer) {
          intent.putExtra(ExternalCommandQueue.EXTRA_PRAYER_ID, payload.optString(ExternalCommandQueue.EXTRA_PRAYER_ID))
          intent.putExtra(ExternalCommandQueue.EXTRA_DATE, payload.optString(ExternalCommandQueue.EXTRA_DATE))
        }
        context.sendBroadcast(intent)
      } catch (_: Exception) {
        /* malformed payload */
      }
    }

    AsyncFunction("pushWearSnapshot") { json: String ->
      WearSnapshotBridge.pushSnapshot(appContext.reactContext ?: return@AsyncFunction, json)
    }

    AsyncFunction("publishAndroidWidgetPreviews") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      AndroidWidgetPreviewPublisher.publish(context, json)
    }

    // Phase 4: Android ongoing "next Salah" notification (Live Activity counterpart).
    AsyncFunction("updateOngoingNotification") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      OngoingSalahNotification.update(context, json)
      null
    }

    AsyncFunction("cancelOngoingNotification") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      OngoingSalahNotification.cancel(context)
      null
    }

    AsyncFunction("applyOngoingPhasePayload") { json: String ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      OngoingSalahNotification.applyPhasePayload(context, json)
      null
    }

    AsyncFunction("canPostPromotedNotifications") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      OngoingSalahNotification.canPostPromoted(context)
    }

    AsyncFunction("openPromotedNotificationSettings") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      OngoingSalahNotification.openPromotedSettings(context)
      null
    }

    AsyncFunction("activateWatchSession") {
      // iOS-only; no-op on Android.
    }

    // MOB-SEC-9 — UNTESTED ON DEVICE (not compiled). FLAG_SECURE on the current
    // (main) activity's window while App Lock is on: recents shows a blank
    // thumbnail and screenshots / screen recording are blocked. Window flags must
    // change on the UI thread. Returns false when there is no activity yet; JS
    // re-applies on every foreground. Phone only: this module isn't linked on TV.
    AsyncFunction("setSecureWindow") { enabled: Boolean ->
      val window = appContext.currentActivity?.window ?: return@AsyncFunction false
      if (enabled) {
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
      true
    }.runOnQueue(Queues.MAIN)

    // MOB-SEC-15 — UNTESTED ON DEVICE. Mirrors the App Lock flag for the ongoing
    // notification's Mark action (OngoingSalahNotification.post / markFromNotification).
    AsyncFunction("setAppLockEnabled") { enabled: Boolean ->
      val context = appContext.reactContext ?: return@AsyncFunction null
      ExternalCommandQueue.setAppLockEnabled(context, enabled)
      null
    }

    // MOB-SEC-15 — UNTESTED ON DEVICE. Read by the headless widget renderer, which
    // draws Mark as an open-app link (PIN, then the confirm screen) while it is set.
    AsyncFunction("isAppLockEnabled") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      ExternalCommandQueue.isAppLockEnabled(context)
    }
  }
}

/**
 * Receives the in-app mark broadcasts (Wear listener, widget click task) for a
 * background mark. Not exported: only this app sends them (App Actions open deep links).
 */
class ExternalCommandReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action != ExternalCommandQueue.ACTION_MARK_CURRENT &&
      action != ExternalCommandQueue.ACTION_MARK_PRAYER
    ) {
      return
    }
    // MOB-SEC-15 (UNTESTED ON DEVICE): while App Lock is on, no mark is queued from
    // here — Wear marks, a stale widget render's Mark broadcast, the focus-lock
    // overlay. Marks then need the app (PIN). Wear's DataItem is deleted by its
    // listener either way, so a refused wrist mark is dropped, not retried.
    if (ExternalCommandQueue.isAppLockEnabled(context)) return

    val payload = when (action) {
      ExternalCommandQueue.ACTION_MARK_PRAYER -> {
        val prayerId = intent.getStringExtra(ExternalCommandQueue.EXTRA_PRAYER_ID) ?: return
        val date = intent.getStringExtra(ExternalCommandQueue.EXTRA_DATE) ?: return
        JSONObject()
          .put("type", "mark-prayer")
          .put("prayerId", prayerId)
          .put("date", date)
          .put("source", intent.getStringExtra("source") ?: "assistant")
      }
      else ->
        JSONObject()
          .put("type", "mark-current-obligatory")
          .put("source", intent.getStringExtra("source") ?: "assistant")
    }

    // The queue write also broadcasts COMMANDS_QUEUED, so a running JS instance drains
    // now; otherwise the next launch / foreground drains it. No service start here:
    // startService() from a background receiver throws on Android 8+.
    ExternalCommandQueue.append(context, payload)
  }
}
