const { loadAppEnv } = require("./scripts/lib/release-app-env.cjs");
const {
  resolvePlatformVersion,
  isFireOsBuild,
  resolveVersionPlatform,
  resolveIosBuildNumber,
  resolveAndroidVersionCode,
} = require("./scripts/lib/platform-versions.cjs");
const {
  WIDGET_APP_GROUP,
  ANDROID_HOME_SCREEN_WIDGETS,
  QUICK_ACTION_ANDROID_ICONS,
} = require("./plugins/homeScreenSurfaces.cjs");
const {
  FOCUS_LOCK_TARGET_GLOB,
  isHardIosEnabled: isFocusLockHardIosEnabled,
} = require("./modules/munib-focus-lock/app.plugin.js");
const { isTopShelfEnabled } = require("./plugins/withTvTopShelf.cjs");

loadAppEnv(__dirname);

function googleClientIdToReversedScheme(clientId) {
  const trimmed = String(clientId || "").trim();
  const match = trimmed.match(/^([\w-]+)\.apps\.googleusercontent\.com$/i);
  if (!match) return null;
  return `com.googleusercontent.apps.${match[1]}`;
}

/** Reversed Google iOS client ID scheme (required for browser OAuth redirect on iOS). */
function googleIosUrlSchemes() {
  const scheme = googleClientIdToReversedScheme(process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_IOS);
  return scheme ? [scheme] : [];
}

/** Reversed Google Android client ID scheme (Custom Tab → app OAuth redirect). */
function googleAndroidOAuthIntentFilter() {
  const scheme = googleClientIdToReversedScheme(process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID_ANDROID);
  if (!scheme) return [];
  return [
    {
      action: "VIEW",
      category: ["BROWSABLE", "DEFAULT"],
      data: [{ scheme, path: "/oauth2redirect" }],
    },
  ];
}

function withIosUrlSchemes(iosConfig) {
  const googleSchemes = googleIosUrlSchemes();
  const prevTypes = iosConfig.infoPlist?.CFBundleURLTypes ?? [];
  const allSchemes = prevTypes.flatMap((entry) =>
    Array.isArray(entry?.CFBundleURLSchemes) ? entry.CFBundleURLSchemes : [],
  );

  /** Product deep links (screenshots, OAuth return, share) — must survive TV prebuild. */
  const needsProductScheme = !allSchemes.includes("munib-tracker");
  const needsGoogle =
    googleSchemes.length > 0 && !googleSchemes.every((s) => allSchemes.includes(s));

  if (!needsProductScheme && !needsGoogle) return iosConfig;

  const nextTypes = [...prevTypes];
  if (needsProductScheme) {
    nextTypes.unshift({
      CFBundleURLName: "munib-tracker",
      CFBundleURLSchemes: ["munib-tracker"],
    });
  }
  if (needsGoogle) {
    nextTypes.push({
      CFBundleURLName: "google-oauth",
      CFBundleURLSchemes: googleSchemes,
    });
  }

  return {
    ...iosConfig,
    infoPlist: {
      ...iosConfig.infoPlist,
      CFBundleURLTypes: nextTypes,
    },
  };
}

/**
 * Config plugins whose native module is excluded from TV autolinking
 * (react-native.config.js → TV_EXCLUDED) and whose only job is adding phone
 * permissions / usage strings. Running them on a TV prebuild would inject
 * CAMERA / RECORD_AUDIO / location permissions into the Leanback manifest.
 */
const TV_SKIPPED_PERMISSION_PLUGINS = new Set([
  "expo-image-picker",
  "expo-document-picker",
  "expo-local-authentication",
  "expo-location",
  "expo-speech-recognition",
]);

/**
 * Permissions that imply hardware TVs do not have. Google Play treats an implied
 * feature as `required="true"`, which hides the app from most Android TV /
 * Fire TV devices (Android TV "Declare hardware requirements for TV").
 * Blocked with tools:node="remove" so merged library manifests cannot re-add them.
 */
const TV_BLOCKED_ANDROID_PERMISSIONS = [
  "android.permission.CAMERA",
  "android.permission.RECORD_AUDIO",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_BACKGROUND_LOCATION",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "android.permission.BLUETOOTH",
  "android.permission.BLUETOOTH_CONNECT",
  // Precise Adhan timing (exact alarms) is a phone-only setting.
  "android.permission.SCHEDULE_EXACT_ALARM",
  // Amazon Fire TV test criteria, group 1: TV apps must not request phone / SMS /
  // wallpaper capabilities. None are used; block them in case a library adds one.
  "android.permission.READ_PHONE_STATE",
  "android.permission.CALL_PHONE",
  "android.permission.CALL_PRIVILEGED",
  "android.permission.MODIFY_PHONE_STATE",
  "android.permission.READ_SMS",
  "android.permission.RECEIVE_SMS",
  "android.permission.SEND_SMS",
  "android.permission.WRITE_SMS",
  "android.permission.SET_WALLPAPER",
  // Not hardware, just unused on TV (MOB-SEC-12): the Expo template keeps these in
  // the main manifest. The overlay is for phone focus lock (not shipped on TV), and
  // the legacy storage pair (maxSdk 32 — still live on most TVs) has no caller:
  // `expo-image-picker` / media access is stubbed on TV (`src/lib/tv-stubs`).
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
];

/**
 * Apple required-reason APIs that our own code calls (D54). Prebuild merges this into the
 * template's `PrivacyInfo.xcprivacy`, so the RN/Expo entries stay. CA92.1 covers the app's
 * own defaults; 1C8F.1 the `group.app.munibtracker.widgets` App Group (widgets, watch,
 * intents, focus lock). tvOS has no App Group. Each extension under `targets/*` ships its
 * own `PrivacyInfo.xcprivacy`.
 */
function iosPrivacyManifests(tvPrebuild) {
  return {
    NSPrivacyAccessedAPITypes: [
      {
        NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
        NSPrivacyAccessedAPITypeReasons: tvPrebuild ? ["CA92.1"] : ["CA92.1", "1C8F.1"],
      },
    ],
  };
}

/** True when generating Apple TV / Android TV native projects (`EXPO_TV=1`). */
function isTvPrebuild() {
  const v = process.env.EXPO_TV?.trim();
  return v === "1" || v === "true";
}

/** @type {import('expo/config').ConfigContext} */
module.exports = ({ config }) => {
  const prebuildPlatform = process.env.EXPO_PREBUILD_PLATFORM?.trim();
  const tvPrebuild = isTvPrebuild();
  const versionPlatform =
    prebuildPlatform === "ios" || prebuildPlatform === "android"
      ? resolveVersionPlatform(prebuildPlatform, { tv: tvPrebuild })
      : "web";
  const appVersion = resolvePlatformVersion(versionPlatform, __dirname);
  const androidVersionCode = resolveAndroidVersionCode(
    resolveVersionPlatform("android", { tv: tvPrebuild }),
  );
  const iosBuildNumber = resolveIosBuildNumber(tvPrebuild ? "tvos" : "ios");
  const vapidPublicKey = (process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY ?? "").trim();
  const appleTeamId = process.env.EXPO_APPLE_TEAM_ID?.trim() || undefined;
  const focusLockHardIos = isFocusLockHardIosEnabled();

  const basePlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const pluginsWithoutQuickActions = basePlugins
    .filter((entry) => {
      const name = typeof entry === "string" ? entry : Array.isArray(entry) ? entry[0] : null;
      if (name === "expo-quick-actions") return false;
      if (tvPrebuild && name && TV_SKIPPED_PERMISSION_PLUGINS.has(name)) return false;
      return true;
    })
    .map((entry) => {
      // TV has no microphone path (Qur'an practice is hidden there): keep the
      // recording permission out of the tvOS plist and the Leanback manifest.
      if (tvPrebuild && Array.isArray(entry) && entry[0] === "expo-audio") {
        return [
          "expo-audio",
          { ...(entry[1] ?? {}), microphonePermission: false, recordAudioAndroid: false },
        ];
      }
      return entry;
    });

  const baseAndroidFilters = Array.isArray(config.android?.intentFilters)
    ? config.android.intentFilters
    : [];

  /** Phone-only native surfaces — break tvOS / Leanback prebuild. */
  const phoneOnlyPlugins = tvPrebuild
    ? []
    : [
        [
          "expo-quick-actions",
          {
            androidIcons: QUICK_ACTION_ANDROID_ICONS,
          },
        ],
        /** Before @bacons/apple-targets: xcode mods run in reverse order, and its base-mod provider must register last. */
        "./plugins/withAppIntentsExtensionDefine.cjs",
        /**
         * NF-3.13 (D17): the Family Controls extensions (`targets/munib-tracker-focus-*`)
         * are generated by default (Apple granted the entitlement on 2026-11-24);
         * EXPO_PUBLIC_FOCUS_LOCK_HARD_IOS=0 leaves them out and iOS ships the soft prompt.
         */
        focusLockHardIos
          ? "@bacons/apple-targets"
          : ["@bacons/apple-targets", { match: `!(${FOCUS_LOCK_TARGET_GLOB})` }],
        ["./modules/munib-focus-lock/app.plugin.js", { hardIos: focusLockHardIos }],
        /** NF-3.25 nearby join (BLE): Bluetooth usage string + Android 12+ scan/advertise permissions. */
        "./modules/munib-nearby/app.plugin.js",
        "./plugins/withExternalCommands.cjs",
        "./plugins/withWearOs.cjs",
        ["react-native-android-widget", { widgets: ANDROID_HOME_SCREEN_WIDGETS }],
        /** After react-native-android-widget so generated provider XML / receivers exist. */
        "./plugins/withAndroidLockScreenWidgets.cjs",
        "./plugins/withAndroidWidgetGallery.cjs",
        /** Qur'an practice Phase 6: lets the minSdk-26 Quran Lab AAR merge into the minSdk-24 app; JS gates on API 26. */
        "./modules/munib-tajweedformer/app.plugin.js",
        /** iOS: TajweedFormer's zf_rt shim exports OrtGetApiBase — keep onnxruntime-react-native on the real runtime. */
        "./plugins/withOnnxruntimeSymbolIsolation.cjs",
        /** iOS: onnxruntime-c from vendor/ (NuGet) while download.onnxruntime.ai is broken (microsoft/onnxruntime#34408). */
        "./plugins/withOnnxruntimeLocalPod.cjs",
        /** iOS: RN privacy aggregation also links the app manifest into the watchOS app (duplicate output). */
        "./plugins/withWatchPrivacyManifestDedup.cjs",
      ];

  const configTvPlugin = [
    "@react-native-tvos/config-tv",
    {
      /**
       * `<uses-feature android.software.leanback required="true">` — Play's Android TV
       * track rejects bundles that don't require Leanback. Phone ships a separate AAB.
       * The Amazon Appstore doesn't document that filter, so Fire OS keeps it optional.
       */
      androidTVRequired: !isFireOsBuild(),
      androidTVBanner: "./assets/images/tv/android-banner.png",
      androidTVIcon: "./assets/images/tv/android-icon.png",
      appleTVImages: {
        icon: "./assets/images/tv/tvos-icon-1280x768.png",
        iconSmall: "./assets/images/tv/tvos-icon-400x240.png",
        iconSmall2x: "./assets/images/tv/tvos-icon-800x480.png",
        topShelf: "./assets/images/tv/tvos-topshelf-1920x720.png",
        topShelf2x: "./assets/images/tv/tvos-topshelf-3840x1440.png",
        topShelfWide: "./assets/images/tv/tvos-topshelf-wide-2320x720.png",
        topShelfWide2x: "./assets/images/tv/tvos-topshelf-wide-4640x1440.png",
      },
    },
  ];

  /**
   * Patch Podfile `use_expo_modules!(exclude: …)` + settings.gradle — phone-only modules
   * on TV builds, TV-only modules (munib-tv-home) on phone builds.
   * See plugins/withTvExpoModuleExcludes.cjs.
   */
  const tvExpoModuleExcludesPlugin = ["./plugins/withTvExpoModuleExcludes.cjs"];
  /** Nil-safe Fabric third-party registry — see plugins/withTvNilSafeFabricComponents.cjs. */
  const tvNilSafeFabricPlugin = tvPrebuild ? ["./plugins/withTvNilSafeFabricComponents.cjs"] : [];
  /** Leanback MainActivity configChanges + TV-absent hardware → optional. */
  const tvAndroidManifestPlugin = tvPrebuild ? ["./plugins/withTvAndroidManifest.cjs"] : [];
  /**
   * Apple TV dynamic Top Shelf extension — opt-in (EXPO_TVOS_TOP_SHELF=1) because it
   * needs its own App ID + tvOS provisioning profile with the App Group (docs/TV.md).
   * Without it the static Top Shelf image from config-tv is shown.
   */
  const tvTopShelfPlugin =
    tvPrebuild && isTopShelfEnabled()
      ? [["./plugins/withTvTopShelf.cjs", { appGroup: WIDGET_APP_GROUP }]]
      : [];

  const iosConfig = withIosUrlSchemes({
    ...config.ios,
    buildNumber: iosBuildNumber,
    ...(appleTeamId ? { appleTeamId } : {}),
    privacyManifests: iosPrivacyManifests(tvPrebuild),
    entitlements: {
      ...(config.ios?.entitlements ?? {}),
      ...(tvPrebuild
        ? {}
        : {
            "com.apple.security.application-groups": [WIDGET_APP_GROUP],
            // Quran Lab TajweedFormer SDK 4 (D66): App Attest makes pronunciation-drill
            // installs hardware-verified (Neural Engine + sharing uploads). Without it the
            // SDK still runs, CPU-only. Phone only — the module is excluded on tvOS.
            "com.apple.developer.devicecheck.appattest-environment": "production",
          }),
    },
  });

  const baseExtra = { ...(config.extra ?? {}) };
  const easExtra = { ...(baseExtra.eas ?? {}) };
  if (tvPrebuild) {
    // Phone widget/Watch/Intents targets must not ship with tvOS EAS builds.
    const build = { ...(easExtra.build ?? {}) };
    const experimental = { ...(build.experimental ?? {}) };
    const iosExp = { ...(experimental.ios ?? {}) };
    delete iosExp.appExtensions;
    experimental.ios = iosExp;
    build.experimental = experimental;
    easExtra.build = build;
  }

  return {
    ...config,
    version: appVersion,
    ios: iosConfig,
    android: {
      ...config.android,
      versionCode: androidVersionCode,
      ...(tvPrebuild
        ? {
            blockedPermissions: [
              ...new Set([
                ...(config.android?.blockedPermissions ?? []),
                ...TV_BLOCKED_ANDROID_PERMISSIONS,
              ]),
            ],
          }
        : {}),
      intentFilters: [...baseAndroidFilters, ...googleAndroidOAuthIntentFilter()],
    },
    plugins: [
      /**
       * NF-2.23b seasonal app icons — phone only, and FIRST on purpose: Expo runs mods
       * last-registered-first, so its manifest pass (moving the launcher filter and
       * `android.app.shortcuts` onto the icon aliases) runs after every other plugin
       * has finished editing MainActivity.
       */
      ...(tvPrebuild ? [] : ["./modules/munib-app-icon/app.plugin.js"]),
      ...pluginsWithoutQuickActions,
      /** No-op unless EXPO_TV=1 / isTV — keeps phone prebuild unchanged. */
      configTvPlugin,
      ...tvExpoModuleExcludesPlugin,
      ...tvNilSafeFabricPlugin,
      ...tvAndroidManifestPlugin,
      ...tvTopShelfPlugin,
      ...phoneOnlyPlugins,
      /** Implied hardware (wifi, camera, mic, location) → required="false" so Play doesn't filter devices. */
      "./plugins/withAndroidOptionalHardware.cjs",
      [
        "@sentry/react-native/expo",
        {
          url: "https://sentry.io/",
          organization: process.env.SENTRY_ORG?.trim() || undefined,
          project: process.env.SENTRY_PROJECT?.trim() || undefined,
        },
      ],
    ],
    extra: {
      ...baseExtra,
      eas: easExtra,
      /** Per-platform marketing semver from .env — used by runtime version helpers on native. */
      iosAppVersion: resolvePlatformVersion(tvPrebuild ? "tvos" : "ios", __dirname),
      androidAppVersion: resolvePlatformVersion(
        resolveVersionPlatform("android", { tv: tvPrebuild }),
        __dirname,
      ),
      webAppVersion: resolvePlatformVersion("web", __dirname),
      tvosAppVersion: resolvePlatformVersion("tvos", __dirname),
      androidTvAppVersion: resolvePlatformVersion("android-tv", __dirname),
      /** Web Push VAPID public key for expo-constants on web. */
      vapidPublicKey: vapidPublicKey || undefined,
      /** Service worker path for web push registration. */
      serviceWorkerPath: "/expo-service-worker.js",
      /** True when this config was evaluated for a TV prebuild. */
      isTvBuild: tvPrebuild || undefined,
    },
  };
};
