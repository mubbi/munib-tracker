import { useRouter } from "expo-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Linking } from "react-native";

import { noteWeeklyReportOpened } from "@/features/reviews/lib/reviewNotificationTap";
import {
  appendInAppNotification,
  clearAllInAppNotifications,
  countUnreadInAppNotifications,
  type InAppNotification,
  type InAppNotificationKind,
  loadInAppNotifications,
  markAllInAppNotificationsRead,
  markInAppNotificationRead,
  mergeServerInAppNotifications,
} from "@/lib/in-app-notifications/storage";
import { toInAppPath } from "@/lib/in-app-path";
import {
  engageServerInApp,
  fetchInAppNotifications,
  markAllServerInAppRead,
  markServerInAppRead,
  resolveInAppOpenTarget,
} from "@/lib/notifications-api";
import { useAuth } from "@/providers/auth-provider";

type InAppNotificationsContextValue = {
  items: InAppNotification[];
  unreadCount: number;
  refresh: () => Promise<void>;
  deliver: (input: {
    kind: InAppNotificationKind;
    title: string;
    body: string;
    route?: string;
    id?: string;
    subtitle?: string | null;
    broadcastId?: number | null;
    serverId?: number | null;
    routeData?: Record<string, unknown> | null;
  }) => Promise<InAppNotification>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  clearAll: () => Promise<void>;
  open: (id: string) => Promise<void>;
};

const InAppNotificationsContext = createContext<InAppNotificationsContextValue | null>(null);

export function InAppNotificationsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { session, isAuthenticated } = useAuth();
  const [items, setItems] = useState<InAppNotification[]>([]);
  // The token the callbacks below use (one read per render, a real memo dep).
  const accessToken = session?.accessToken;
  // Latest session for the async sync; synced after commit (not during render).
  const sessionRef = useRef(session);
  useLayoutEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const refresh = useCallback(async () => {
    setItems(await loadInAppNotifications());
  }, []);

  const syncFromServer = useCallback(async () => {
    const token = sessionRef.current?.accessToken;
    // Key server inbox identity by user, not by rotating access token.
    if (!isAuthenticated || !session?.userId || !token) {
      await refresh();
      return;
    }
    try {
      const serverItems = await fetchInAppNotifications(token);
      setItems(await mergeServerInAppNotifications(serverItems));
    } catch {
      await refresh();
    }
  }, [isAuthenticated, refresh, session?.userId]);

  useEffect(() => {
    void syncFromServer();
  }, [syncFromServer]);

  const deliver = useCallback(
    async (input: {
      kind: InAppNotificationKind;
      title: string;
      body: string;
      route?: string;
      id?: string;
      subtitle?: string | null;
      broadcastId?: number | null;
      serverId?: number | null;
      routeData?: Record<string, unknown> | null;
    }) => {
      const created = await appendInAppNotification(input);
      await refresh();
      return created;
    },
    [refresh],
  );

  const markRead = useCallback(
    async (id: string) => {
      const item =
        items.find((entry) => entry.id === id) ??
        (await loadInAppNotifications()).find((entry) => entry.id === id);
      await markInAppNotificationRead(id);
      if (isAuthenticated && accessToken && item?.serverId != null) {
        try {
          await markServerInAppRead(accessToken, item.serverId);
        } catch {
          // Local mark still applies offline.
        }
      }
      await refresh();
    },
    [isAuthenticated, items, refresh, accessToken],
  );

  const markAllRead = useCallback(async () => {
    await markAllInAppNotificationsRead();
    if (isAuthenticated && accessToken) {
      try {
        await markAllServerInAppRead(accessToken);
      } catch {
        // Local mark still applies offline.
      }
    }
    await refresh();
  }, [isAuthenticated, refresh, accessToken]);

  const clearAll = useCallback(async () => {
    await clearAllInAppNotifications();
    await refresh();
  }, [refresh]);

  const open = useCallback(
    async (id: string) => {
      const item =
        items.find((entry) => entry.id === id) ??
        (await loadInAppNotifications()).find((entry) => entry.id === id);
      await markRead(id);
      if (isAuthenticated && accessToken && item?.serverId != null) {
        try {
          await engageServerInApp(accessToken, item.serverId, "open");
        } catch {
          // Engage is best-effort.
        }
      }
      if (!item) return;
      // A fresh weekly report is a review value moment (surfaces back on Home).
      noteWeeklyReportOpened(item.kind, item.id, item.createdAt);
      const target = resolveInAppOpenTarget(item);
      if (target.type === "external" && target.value) {
        if (isAuthenticated && accessToken && item.serverId != null) {
          try {
            await engageServerInApp(accessToken, item.serverId, "click");
          } catch {
            // Best-effort.
          }
        }
        await Linking.openURL(target.value).catch(() => undefined);
        return;
      }
      // Only an in-app path is pushed (same guard as push-notification taps).
      const route = target.type === "route" ? toInAppPath(target.value) : null;
      if (route) {
        if (
          item.kind === "admin_announcement" &&
          isAuthenticated &&
          accessToken &&
          item.serverId != null
        ) {
          try {
            await engageServerInApp(accessToken, item.serverId, "click");
          } catch {
            // Best-effort.
          }
        }
        router.push(route as never);
      }
    },
    [isAuthenticated, items, markRead, router, accessToken],
  );

  const value = useMemo<InAppNotificationsContextValue>(
    () => ({
      items,
      unreadCount: countUnreadInAppNotifications(items),
      refresh: syncFromServer,
      deliver,
      markRead,
      markAllRead,
      clearAll,
      open,
    }),
    [items, syncFromServer, deliver, markRead, markAllRead, clearAll, open],
  );

  return (
    <InAppNotificationsContext.Provider value={value}>
      {children}
    </InAppNotificationsContext.Provider>
  );
}

export function useInAppNotifications(): InAppNotificationsContextValue {
  const ctx = useContext(InAppNotificationsContext);
  if (!ctx) throw new Error("useInAppNotifications must be used within InAppNotificationsProvider");
  return ctx;
}
