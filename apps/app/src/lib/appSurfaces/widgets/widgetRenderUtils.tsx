// Builds widget JSX consumed by react-native-android-widget via direct function
// calls, so opt out of the React Compiler to avoid "Invalid hook call" (blank widget).
"use no memo";

import type React from "react";
import type { WidgetInfo, WidgetRepresentation } from "react-native-android-widget";
import i18n from "@/i18n";
import { buildAppUrl } from "@/lib/app-links";
import {
  AndroidLockScreenInline,
  AndroidLockScreenStrip,
  isCompactWidgetSurface,
} from "@/lib/appSurfaces/widgets/androidCompact";
import type { WidgetMarkClickAction } from "@/lib/appSurfaces/widgets/constants";
import { recentLocalWidgetMarks } from "@/lib/appSurfaces/widgets/localWidgetMarks";
import { resolveSnapshotAt } from "@/lib/appSurfaces/widgets/resolveSnapshotAt";
import { readWidgetSnapshot } from "@/lib/appSurfaces/widgets/snapshotStorage";
import type {
  WidgetHexColor,
  WidgetSectionBase,
  WidgetThemeSnapshot,
} from "@/lib/appSurfaces/widgets/types";
import {
  type ResolvedWidgetTheme,
  resolveWidgetTheme,
} from "@/lib/appSurfaces/widgets/widgetTokens";
import { nativeIsAppLockEnabled, nativePeekCommands } from "@/lib/external-commands/native-bridge";

/** The confirm screen a locked widget's Mark opens (PIN first, then one tap). */
export const WIDGET_LOCKED_MARK_URI = buildAppUrl("/mark-current");

/** The Mark control's click props for `AndroidSurfaceCard`. */
export type WidgetMarkControl =
  | { markClickAction: WidgetMarkClickAction; markClickActionData: Record<string, unknown> }
  | { markUri: string };

/**
 * MOB-SEC-15: while App Lock is on (the flag mirrored into the native prefs), Mark
 * opens the app at the `/mark-current` confirm screen — the PIN first — instead
 * of the in-app mark broadcast. App Lock off: the one-tap broadcast, as before.
 * (`ExternalCommandReceiver` also refuses marks while the flag is set, for a
 * render made before it changed.)
 */
export function widgetMarkControl(
  appLocked: boolean,
  clickAction: WidgetMarkClickAction,
  clickActionData: Record<string, unknown>,
): WidgetMarkControl {
  return appLocked
    ? { markUri: WIDGET_LOCKED_MARK_URI }
    : { markClickAction: clickAction, markClickActionData: clickActionData };
}

/** The App Lock flag for this render (false when the native side can't tell). */
export async function readWidgetAppLock(): Promise<boolean> {
  return nativeIsAppLockEnabled();
}

/**
 * The stored snapshot re-derived for this moment: next Salah after its Adhan,
 * live countdown, midnight rollover, due adhkar set and queued marks.
 */
export async function readSnapshotForWidget(now: Date = new Date()) {
  const [snapshot, queued] = await Promise.all([readWidgetSnapshot(), nativePeekCommands()]);
  const recent = recentLocalWidgetMarks(now.getTime());
  return resolveSnapshotAt(snapshot, now, {
    pending: [...queued, ...recent],
    t: (key, fallback, options) => i18n.t(key, { defaultValue: fallback, ...options }),
  });
}

function toWidgetThemeSnapshot(resolved: ResolvedWidgetTheme): WidgetThemeSnapshot {
  return {
    isDark: resolved.isDark,
    followsSystem: true,
    primary: resolved.primary as WidgetHexColor,
    primaryText: resolved.primaryText as WidgetHexColor,
    background: resolved.background as WidgetHexColor,
    cardBackground: resolved.cardBackground as WidgetHexColor,
    textPrimary: resolved.textPrimary as WidgetHexColor,
    textSecondary: resolved.textSecondary as WidgetHexColor,
    border: resolved.border as WidgetHexColor,
    success: resolved.success as WidgetHexColor,
    warning: resolved.warning as WidgetHexColor,
  };
}

/**
 * When Appearance is System, emit true light + dark trees so Android 12+ can
 * follow wallpaper/system. When the user forced light/dark, both slots use the
 * snapshot theme so widgets match Settings.
 */
export function withDualThemeSnapshot(
  theme: WidgetThemeSnapshot,
  build: (cardTheme: WidgetThemeSnapshot) => React.ReactElement,
): WidgetRepresentation {
  if (!theme.followsSystem) {
    return { light: build(theme), dark: build(theme) };
  }
  const primary = theme.primary;
  return {
    light: build(
      toWidgetThemeSnapshot(resolveWidgetTheme({ isDark: false, primaryColor: primary })),
    ),
    dark: build(toWidgetThemeSnapshot(resolveWidgetTheme({ isDark: true, primaryColor: primary }))),
  };
}

export function renderCompactOrCard(
  info: WidgetInfo,
  section: WidgetSectionBase,
  accentColor: WidgetHexColor,
  theme: WidgetThemeSnapshot,
  renderCard: (cardTheme: WidgetThemeSnapshot) => React.ReactElement,
): WidgetRepresentation {
  if (isCompactWidgetSurface(info)) {
    const compact = (cardTheme: WidgetThemeSnapshot): React.ReactElement =>
      info.height <= 56 ? (
        <AndroidLockScreenInline
          line={section.lockScreenLine}
          deepLink={section.deepLink}
          accentColor={accentColor}
          theme={cardTheme}
          accessibilityLabel={section.accessibilityLabel}
        />
      ) : (
        <AndroidLockScreenStrip
          title={section.title}
          line={section.lockScreenLine}
          detail={section.lockScreenDetail}
          deepLink={section.deepLink}
          accentColor={accentColor}
          theme={cardTheme}
          accessibilityLabel={section.accessibilityLabel}
        />
      );
    return withDualThemeSnapshot(theme, compact);
  }
  return withDualThemeSnapshot(theme, renderCard);
}
