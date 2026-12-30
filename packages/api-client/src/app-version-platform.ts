/**
 * `X-App-Platform` values — one per separately versioned build (phone, web, Apple TV,
 * Android TV, Fire TV). Canonical list and rules: `@munib-tracker/shared/app-version-platforms`.
 */
export {
  type AppVersionPlatform as AppPlatform,
  normalizeAppVersionPlatform as normalizeAppPlatform,
} from "@munib-tracker/shared/app-version-platforms";
