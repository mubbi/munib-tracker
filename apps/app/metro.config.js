const fs = require("node:fs");
const path = require("node:path");
const { getSentryExpoConfig } = require("@sentry/react-native/metro");

// Queue fs ops on EMFILE instead of crashing. Metro's BinaryFileStore + async
// route HMR can open thousands of metro-cache files in parallel on Windows.
try {
  require("graceful-fs").gracefulify(fs);
} catch {
  // optional transitive dep; ignore if not hoisted
}

// realpathSync keeps drive-letter casing stable on Windows (e: vs E:). Metro's
// FileMap lookups are case-sensitive; mixed casing breaks monorepo resolves.
const projectRoot = fs.realpathSync.native(__dirname);
const monorepoRoot = fs.realpathSync.native(path.resolve(projectRoot, "../.."));
const config = getSentryExpoConfig(projectRoot, {
  autoWrapExpoRouterErrorBoundary: true,
});

// Expo monorepo watchFolders include every workspace package (api, marketing-web,
// tooling). That + ~458 async web chunks fans out HMR transforms until Windows
// hits EMFILE on metro-cache reads. Keep only packages the product app imports.
/** Case-fold paths on Windows so `E:\…` and `e:\…` match in Set lookups. */
function watchPathKey(p) {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
const appWatchFolders = new Set(
  [
    // Do NOT watch root node_modules on Windows — tens of thousands of watch
    // handles tip the process into EMFILE before BinaryFileStore even runs.
    // Resolution still uses nodeModulesPaths; dep edits need a Metro restart.
    path.join(monorepoRoot, "packages/shared"),
    path.join(monorepoRoot, "packages/theme"),
    path.join(monorepoRoot, "packages/api-client"),
    path.join(monorepoRoot, "packages/api-contract"),
  ].map(watchPathKey),
);
if (process.platform !== "win32") {
  appWatchFolders.add(watchPathKey(path.join(monorepoRoot, "node_modules")));
}
config.watchFolders = (config.watchFolders || []).filter((folder) =>
  appWatchFolders.has(watchPathKey(folder)),
);

// Windows: disk metro-cache + async-route HMR opens thousands of .mp files in
// parallel (buildSubgraph Promise.all) and hits EMFILE. Keep transforms in
// memory for this process instead. Opt back into disk with METRO_DISK_CACHE=1.
if (process.platform === "win32" && process.env.METRO_DISK_CACHE !== "1") {
  const map = new Map();
  config.cacheStores = [
    {
      name: "MemoryTransformStore",
      get(key) {
        const k = key.toString("hex");
        return map.has(k) ? map.get(k) : null;
      },
      set(key, value) {
        map.set(key.toString("hex"), value);
      },
      clear() {
        map.clear();
      },
    },
  ];
}

// Cap transform workers on Windows (16-core default ≈ 8–10 workers). Override
// with METRO_MAX_WORKERS when needed.
if (process.platform === "win32") {
  const fromEnv = Number(process.env.METRO_MAX_WORKERS);
  config.maxWorkers =
    Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : Math.min(config.maxWorkers ?? 2, 2);
}

// Expo monorepo watchFolders include apps/app. A local `dist/` (expo export) can
// hold tens of thousands of hashed chunks; on Windows the native watcher then
// times out ("Failed to start watch mode"), leaving DependencyGraph without
// `_resolutionCache` and crashing SSR with "Cannot read properties of undefined
// (reading 'get')". Keep export / lab / native / asset output out of the graph.
/** Match an absolute directory and its descendants on Windows or POSIX. */
function absoluteDirPattern(absDir) {
  const escaped = path
    .resolve(absDir)
    .split(/[/\\]/)
    .map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\\\/]");
  return new RegExp(`^${escaped}([\\\\/]|$)`);
}

const existingBlockList = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existingBlockList)
    ? existingBlockList
    : existingBlockList
      ? [existingBlockList]
      : []),
  absoluteDirPattern(path.join(projectRoot, "dist")),
  absoluteDirPattern(path.join(projectRoot, "web-build")),
  absoluteDirPattern(path.join(projectRoot, ".lighthouse")),
  absoluteDirPattern(path.join(projectRoot, ".screenshots-work")),
  absoluteDirPattern(path.join(projectRoot, "android")),
  absoluteDirPattern(path.join(projectRoot, "ios")),
  absoluteDirPattern(path.join(projectRoot, "store-assets")),
  absoluteDirPattern(path.join(projectRoot, "scripts")),
  absoluteDirPattern(path.join(projectRoot, "targets")),
  absoluteDirPattern(path.join(projectRoot, ".expo")),
];

// `@/assets/*` maps to `./assets/*` in tsconfig (not `./src/assets/*` like `@/*`).
// Mirror jest.config.js: resolve this before the generic `@/*` alias.
/** Content-area route loader while async chunks bundle (web). Keeps prior UI visible. */
const routeSuspenseFallback = path.join(
  projectRoot,
  "src/components/navigation/route-suspense-fallback.tsx",
);

/**
 * The resolver below aliases two *internal* files of Expo packages. If an SDK
 * upgrade moves them, the alias silently stops matching (the custom loader / web
 * push shim just disappear), so fail loudly at Metro start-up instead.
 */
function assertInternalAliasTarget(pkg, relFile, importerFiles, needle) {
  const pkgDir = path.dirname(require.resolve(`${pkg}/package.json`, { paths: [projectRoot] }));
  const target = path.join(pkgDir, relFile);
  const importers = importerFiles.map((f) => path.join(pkgDir, f));
  const stillImported = importers.some(
    (f) => fs.existsSync(f) && fs.readFileSync(f, "utf8").includes(needle),
  );
  if (!fs.existsSync(target) || !stillImported) {
    throw new Error(
      `[metro.config] ${pkg}/${relFile} is no longer imported via "${needle}". ` +
        "Update the matching alias in metro.config.js resolveRequest (see apps/app/AGENTS.md, Expo internals we depend on).",
    );
  }
}
assertInternalAliasTarget(
  "expo-router",
  "build/views/SuspenseFallback.js",
  ["build/exports.js", "build/useScreens.js"],
  "./views/SuspenseFallback",
);
assertInternalAliasTarget(
  "expo-notifications",
  "build/PushTokenManager.js",
  ["build/getDevicePushTokenAsync.js", "build/TokenEmitter.js"],
  "./PushTokenManager",
);

/**
 * Orval used to wipe+rewrite packages/api-client/src/generated (now clean:false
 * in orval.config.ts). If generated files still disappear from Metro's FileMap
 * on Windows, doesFileExist can be false while paths exist on disk — fall back
 * to real fs for relative imports under packages/*. SHA-1 failures still need a
 * Metro restart (`pnpm --filter app dev:clear`).
 */
function resolveWorkspaceRelativeFromDisk(originModulePath, moduleName, sourceExts) {
  if (!moduleName.startsWith("./") && !moduleName.startsWith("../")) {
    return null;
  }
  const origin = (originModulePath || "").replace(/\\/g, "/").toLowerCase();
  if (!origin.includes("/packages/")) {
    return null;
  }
  const base = path.resolve(path.dirname(originModulePath), moduleName);
  const exts = sourceExts?.length ? sourceExts : ["ts", "tsx", "js", "jsx", "mjs", "cjs", "json"];
  for (const ext of exts) {
    const candidate = `${base}.${ext}`;
    if (fs.existsSync(candidate)) {
      return { type: "sourceFile", filePath: candidate };
    }
  }
  if (fs.existsSync(base) && fs.statSync(base).isFile()) {
    return { type: "sourceFile", filePath: base };
  }
  for (const ext of exts) {
    const candidate = path.join(base, `index.${ext}`);
    if (fs.existsSync(candidate)) {
      return { type: "sourceFile", filePath: candidate };
    }
  }
  return null;
}

/** Phone-only native packages — stubbed for Apple TV / Android TV Metro (`EXPO_TV=1`). */
const isTvMetro =
  process.env.EXPO_TV === "1" || process.env.EXPO_TV === "true" || process.env.EXPO_TV === "True";
const tvNativeStubs = isTvMetro
  ? {
      "expo-speech-recognition": path.join(
        projectRoot,
        "src/lib/tv-stubs/expo-speech-recognition.ts",
      ),
      "react-native-android-widget": path.join(
        projectRoot,
        "src/lib/tv-stubs/react-native-android-widget.ts",
      ),
      "expo-quick-actions": path.join(projectRoot, "src/lib/tv-stubs/expo-quick-actions.ts"),
      "expo-web-browser": path.join(projectRoot, "src/lib/tv-stubs/expo-web-browser.ts"),
      "react-native-webview": path.join(projectRoot, "src/lib/tv-stubs/react-native-webview.ts"),
      "react-native-pager-view": path.join(
        projectRoot,
        "src/lib/tv-stubs/react-native-pager-view.tsx",
      ),
      "expo-notifications": path.join(projectRoot, "src/lib/tv-stubs/expo-notifications.ts"),
      "expo-location": path.join(projectRoot, "src/lib/tv-stubs/expo-location.ts"),
      "expo-sensors": path.join(projectRoot, "src/lib/tv-stubs/expo-sensors.ts"),
      "expo-haptics": path.join(projectRoot, "src/lib/tv-stubs/expo-haptics.ts"),
      "expo-hinge": path.join(projectRoot, "src/lib/tv-stubs/expo-hinge.ts"),
      "expo-local-authentication": path.join(
        projectRoot,
        "src/lib/tv-stubs/expo-local-authentication.ts",
      ),
      "expo-image-picker": path.join(projectRoot, "src/lib/tv-stubs/expo-image-picker.ts"),
      "expo-document-picker": path.join(projectRoot, "src/lib/tv-stubs/expo-document-picker.ts"),
      "expo-sharing": path.join(projectRoot, "src/lib/tv-stubs/expo-sharing.ts"),
      "expo-store-review": path.join(projectRoot, "src/lib/tv-stubs/expo-store-review.ts"),
      "expo-speech": path.join(projectRoot, "src/lib/tv-stubs/expo-speech.ts"),
      "expo-apple-authentication": path.join(
        projectRoot,
        "src/lib/tv-stubs/expo-apple-authentication.ts",
      ),
      "expo-navigation-bar": path.join(projectRoot, "src/lib/tv-stubs/expo-navigation-bar.ts"),
      "expo-clipboard": path.join(projectRoot, "src/lib/tv-stubs/expo-clipboard.ts"),
      // Qur'an practice listener runtime — phone/web only (no microphone path on TV).
      "onnxruntime-react-native": path.join(
        projectRoot,
        "src/lib/tv-stubs/onnxruntime-react-native.ts",
      ),
    }
  : null;

/**
 * Apple TV density shim: tvOS lays out at 1920×1080pt (2× Android TV dp), so
 * `expo-symbols` resolves to a wrapper that doubles `size` (see
 * src/lib/tv-shims/expo-symbols.tsx). The shim's own import of the real package
 * falls through to normal resolution.
 */
const tvosSymbolsShim = path.join(projectRoot, "src/lib/tv-shims/expo-symbols.tsx");

/**
 * Web: expo-notifications' web PushTokenManager warns on every load (its own
 * auto-registration side effect adds a token listener). Swap in a silent no-op.
 */
const webPushTokenManagerShim = path.join(
  projectRoot,
  "src/lib/web-shims/expo-notifications-push-token-manager.ts",
);

const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Expo 58 emits this extensionless import. RN Web 0.22's wildcard
  // exports map it to dist/index/index.js. The public entry is dist/index.js.
  if (platform === "web" && moduleName === "react-native-web/dist/index") {
    return context.resolveRequest(context, "react-native-web", platform);
  }
  // expo-system-ui 58 requires a callable CommonJS export that RN Web
  // moved to its ESM StyleSheet compiler in 0.22.
  if (platform === "web" && moduleName === "react-native-web/dist/cjs/modules/normalizeColor") {
    return {
      type: "sourceFile",
      filePath: path.join(projectRoot, "src/lib/web-shims/normalize-color.cjs"),
    };
  }
  if (tvNativeStubs?.[moduleName]) {
    return { type: "sourceFile", filePath: tvNativeStubs[moduleName] };
  }
  if (
    isTvMetro &&
    platform === "ios" &&
    moduleName === "expo-symbols" &&
    watchPathKey(context.originModulePath || "") !== watchPathKey(tvosSymbolsShim)
  ) {
    return { type: "sourceFile", filePath: tvosSymbolsShim };
  }
  if (moduleName.startsWith("@/assets/")) {
    const assetPath = path.join(projectRoot, "assets", moduleName.slice("@/assets/".length));
    return context.resolveRequest(context, assetPath, platform);
  }
  // Async routes always use expo-router's built-in SuspenseFallback (tiny toast /
  // blank). Alias it to our themed content-space placeholder instead.
  const origin = (context.originModulePath || "").replace(/\\/g, "/");
  if (
    platform === "web" &&
    moduleName === "./PushTokenManager" &&
    origin.includes("/expo-notifications/build/")
  ) {
    return { filePath: webPushTokenManagerShim, type: "sourceFile" };
  }
  if (
    origin.includes("/expo-router/") &&
    (moduleName === "./views/SuspenseFallback" ||
      moduleName.endsWith("/views/SuspenseFallback") ||
      moduleName === "expo-router/build/views/SuspenseFallback")
  ) {
    return { filePath: routeSuspenseFallback, type: "sourceFile" };
  }
  try {
    if (originalResolveRequest) {
      return originalResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    const fromDisk = resolveWorkspaceRelativeFromDisk(
      context.originModulePath,
      moduleName,
      context.sourceExts,
    );
    if (fromDisk) {
      return fromDisk;
    }
    throw error;
  }
};

// Serve the Web Push service worker in dev so /expo-service-worker.js is available at localhost
config.server = config.server || {};
const originalEnhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware) => {
  const base =
    typeof originalEnhanceMiddleware === "function"
      ? originalEnhanceMiddleware(middleware)
      : middleware;
  return (req, res, next) => {
    const url = req.url?.split("?")[0];
    if (url === "/expo-service-worker.js") {
      const swPath = path.join(projectRoot, "public", "expo-service-worker.js");
      if (fs.existsSync(swPath)) {
        res.setHeader("Content-Type", "application/javascript");
        res.end(fs.readFileSync(swPath, "utf8"));
        return;
      }
    }
    if (url === "/manifest.json") {
      const manifestPath = path.join(projectRoot, "public", "manifest.json");
      if (fs.existsSync(manifestPath)) {
        res.setHeader("Content-Type", "application/manifest+json");
        res.end(fs.readFileSync(manifestPath, "utf8"));
        return;
      }
    }
    if (url === "/apple-touch-icon.png") {
      const iconPath = path.join(projectRoot, "public", "apple-touch-icon.png");
      if (fs.existsSync(iconPath)) {
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.end(fs.readFileSync(iconPath));
        return;
      }
    }
    if (url === "/favicon.ico") {
      const icoPublic = path.join(projectRoot, "public", "favicon.ico");
      const icoAssets = path.join(projectRoot, "assets", "images", "favicon.ico");
      const icoPath = fs.existsSync(icoPublic)
        ? icoPublic
        : fs.existsSync(icoAssets)
          ? icoAssets
          : null;
      if (icoPath) {
        res.setHeader("Content-Type", "image/x-icon");
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.end(fs.readFileSync(icoPath));
        return;
      }
    }
    /** Serve PWA / notification icons without Metro asset resolution. */
    const assetMatch = url?.match(/^\/assets\/images\/([^?]+)$/);
    if (assetMatch) {
      const safe = assetMatch[1]
        .replace(/\\/g, "/")
        .split("/")
        .filter((p) => p && p !== "..");
      const imagesDir = path.join(projectRoot, "assets", "images");
      const filePath = path.join(imagesDir, ...safe);
      if (
        filePath.startsWith(imagesDir) &&
        fs.existsSync(filePath) &&
        fs.statSync(filePath).isFile()
      ) {
        const ext = path.extname(filePath).toLowerCase();
        const mime =
          ext === ".png"
            ? "image/png"
            : ext === ".jpg" || ext === ".jpeg"
              ? "image/jpeg"
              : ext === ".webp"
                ? "image/webp"
                : ext === ".gif"
                  ? "image/gif"
                  : "application/octet-stream";
        res.setHeader("Content-Type", mime);
        res.setHeader("Cache-Control", "public, max-age=86400");
        res.end(fs.readFileSync(filePath));
        return;
      }
    }
    return base(req, res, next);
  };
};

// Release bundles (reactnative.dev/docs/performance → "Using console.* statements"):
// strip console.log/info/debug/trace from app code AND node_modules. Terser only
// runs when minifying (store/EAS/local release builds + `expo export`), so dev and
// Jest logging are untouched. `pure_funcs` drops a call only when its result is
// unused and keeps side-effecting arguments; warn/error stay for Sentry + diagnostics.
config.transformer.minifierConfig = {
  ...config.transformer.minifierConfig,
  compress: {
    ...config.transformer.minifierConfig?.compress,
    pure_funcs: ["console.log", "console.info", "console.debug", "console.trace"],
  },
};

module.exports = config;
