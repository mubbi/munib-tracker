/** Shared constants for home-screen widgets (iOS WidgetKit + Android App Widgets). */
export const WIDGET_APP_GROUP = "group.app.munibtracker.widgets";
export const WIDGET_SNAPSHOT_KEY = "widget_snapshot_v1";
/** Pending external commands (Siri, watch, wear, assistant) — drained by phone app. */
export const PENDING_COMMANDS_KEY = "pending_commands_v1";
/**
 * App Lock on/off (1 / 0) mirrored for native surfaces (MOB-SEC-15): iOS App Group
 * (`ExternalCommandQueue.appLockKey`), Android `munib_external_commands` prefs
 * (`ExternalCommandQueue.KEY_APP_LOCK`). Not user data — re-written on every launch.
 */
export const APP_LOCK_FLAG_KEY = "app_lock_enabled_v1";

/** iOS static home-screen shortcut limit (UIApplicationShortcutItem). */
export const IOS_QUICK_ACTION_LIMIT = 4;
/** Android launcher shortcut limit when the device does not report `maxCount`. */
export const ANDROID_QUICK_ACTION_LIMIT = 4;
/**
 * Static shortcuts in `res/xml/shortcuts.xml` (`plugins/withExternalCommands.cjs`).
 * Android counts them against the same per-activity limit as the dynamic ones.
 */
export const ANDROID_STATIC_SHORTCUT_COUNT = 1;
