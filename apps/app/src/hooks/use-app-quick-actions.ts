import type { Action } from "expo-quick-actions";
import * as QuickActions from "expo-quick-actions";
import { type Href, useRouter } from "expo-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";

import {
  resolveQuickActionHref,
  syncAppQuickActions,
} from "@/lib/appSurfaces/quickActions/syncQuickActions";
import { nativeEnqueueCommand } from "@/lib/external-commands/native-bridge";

/**
 * Module-level guard: `expo-quick-actions`'s `useQuickActionRouting` re-runs its
 * effect whenever `router` identity changes and re-navigates to
 * `QuickActions.initial`. For Mark my Salah that re-opens `/mark-current`, which
 * enqueues another mark and (with cascading resolve) completes every Salah.
 * We handle routing ourselves and only honor each cold-start initial once.
 */
let handledInitialQuickActionKey: string | null = null;

/** The Mark my Salah quick action's registry href (`quickActions/registry.ts`). */
const MARK_CURRENT_HREF = "/mark-current";

/**
 * MOB-SEC-5: the URL route `/mark-current` now asks before marking (any web
 * page or app can open it). The app-icon quick action stays one tap: it reaches
 * JS through `expo-quick-actions` (iOS `UIApplicationShortcutItem`; Android an
 * explicit `expo.modules.quickactions.SHORTCUT` intent with a Bundle extra), a
 * channel a web page can't produce, so it writes the same native command queue
 * as widgets and Siri — the processor marks it with an Undo toast on the tracker.
 */
async function markCurrentFromQuickAction(router: { navigate: (href: Href) => void }) {
  await nativeEnqueueCommand({ type: "mark-current-obligatory", source: "quick_action" });
  router.navigate("/(tabs)/tracker");
}

function quickActionDedupeKey(action: Action): string {
  const href = typeof action.params?.href === "string" ? action.params.href : "";
  return `${action.id ?? ""}:${href}`;
}

/** Home-screen app-icon quick actions (NF-1.30). Pass `enabled: false` on TV. */
export function useAppQuickActions(enabled = true): void {
  const { t } = useTranslation();
  const router = useRouter();
  const routerRef = useRef(router);
  useLayoutEffect(() => {
    routerRef.current = router;
  });

  useEffect(() => {
    if (!enabled || Platform.OS === "web") return;

    let isMounted = true;

    const navigate = (action: Action, fromInitial: boolean) => {
      if (!isMounted) return;
      const href = resolveQuickActionHref(action);
      if (!href) return;

      if (fromInitial) {
        const key = quickActionDedupeKey(action);
        if (handledInitialQuickActionKey === key) return;
        handledInitialQuickActionKey = key;
      }

      // Match expo-quick-actions/router: defer so the navigator is ready.
      setTimeout(() => {
        if (!isMounted) return;
        if (href === MARK_CURRENT_HREF) {
          void markCurrentFromQuickAction(routerRef.current);
          return;
        }
        routerRef.current.navigate(href as Href, { withAnchor: true });
      }, 0);
    };

    if (QuickActions.initial) {
      navigate(QuickActions.initial, true);
    }

    const sub = QuickActions.addListener((event) => navigate(event, false));
    return () => {
      isMounted = false;
      sub?.remove();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || Platform.OS === "web") return;
    void syncAppQuickActions(t);
  }, [enabled, t]);
}

/** Test-only: reset the initial-action dedupe guard between Jest cases. */
export function __resetQuickActionInitialDedupeForTests(): void {
  handledInitialQuickActionKey = null;
}
