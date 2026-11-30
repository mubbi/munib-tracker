import type {
  ContentReportIssueType,
  ContentReportReference,
} from "@munib-tracker/shared/types/content-report";
import Constants from "expo-constants";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Platform } from "react-native";

import { ContentReportAuthGate } from "@/components/content-report/content-report-auth-gate";
import { ContentReportContext } from "@/components/content-report/content-report-context";
import { ContentReportSheet } from "@/components/content-report/content-report-sheet";
import { useIsOnline } from "@/hooks/use-is-online";
import { attempt } from "@/lib/attempt";
import {
  isGuestReportError,
  isOfflineReportError,
  type ReportAttachmentInput,
  submitContentReport,
} from "@/lib/content-report-api";
import { enqueueContentReport, flushContentReportQueue } from "@/lib/content-report-queue";
import { useAuth } from "@/providers/auth-provider";
import { useToast } from "@/providers/toast-provider";

export function ContentReportProvider({ children }: { children: ReactNode }) {
  const { session, isGuest } = useAuth();
  const toast = useToast();
  const { t } = useTranslation();
  const online = useIsOnline();
  const [activeRef, setActiveRef] = useState<ContentReportReference | null>(null);
  const [authGateVisible, setAuthGateVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Latest toast / t for the async flush, synced after commit (the flush runs
  // from effects, after this) so `flushQueue` keeps its identity.
  const toastRef = useRef(toast);
  const tRef = useRef(t);
  useLayoutEffect(() => {
    toastRef.current = toast;
    tRef.current = t;
  }, [toast, t]);
  const flushInFlight = useRef(false);
  const wasOnline = useRef(online);

  const flushQueue = useCallback(async () => {
    const token = session?.accessToken;
    if (!token || isGuest || flushInFlight.current) return;
    flushInFlight.current = true;
    // A failure leaves the reports queued.
    await attempt(async () => {
      const sent = await flushContentReportQueue(token);
      if (sent > 0) {
        toastRef.current.success(
          sent === 1
            ? tRef.current("contentReport.queuedSentOne")
            : tRef.current("contentReport.queuedSentMany", { count: sent }),
        );
      }
    });
    flushInFlight.current = false;
  }, [session?.accessToken, isGuest]);

  // Flush once when a linked session becomes available — not on tab focus/refocus.
  useEffect(() => {
    void flushQueue();
  }, [flushQueue]);

  // Flush only on offline → online transitions (not every render while online).
  useEffect(() => {
    const becameOnline = online && !wasOnline.current;
    wasOnline.current = online;
    if (becameOnline) void flushQueue();
  }, [online, flushQueue]);

  const openReport = useCallback(
    (ref: ContentReportReference) => {
      if (isGuest || !session?.accessToken) {
        setAuthGateVisible(true);
        return;
      }
      setActiveRef(ref);
    },
    [isGuest, session?.accessToken],
  );

  const closeSheet = useCallback(() => {
    setActiveRef(null);
  }, []);

  const handleSubmit = useCallback(
    async (values: {
      issueType: ContentReportIssueType;
      description: string;
      suggestedCorrection: string;
      userReference: string;
      attachments: ReportAttachmentInput[];
    }) => {
      const token = session?.accessToken;
      if (!activeRef || !token) return;

      const payload = {
        issueType: values.issueType,
        description: values.description,
        suggestedCorrection: values.suggestedCorrection || undefined,
        userReference: values.userReference || undefined,
        content: activeRef,
        appVersion: Constants.expoConfig?.version ?? "1.0.0",
        platform: Platform.OS,
      };

      setSubmitting(true);
      const submitted = await attempt(async () => {
        await submitContentReport(token, payload, values.attachments);
        toast.success(t("contentReport.submitSuccess"));
        closeSheet();
      });
      if (!submitted.ok) {
        const error = submitted.error;
        if (isGuestReportError(error)) {
          closeSheet();
          setAuthGateVisible(true);
        } else if (isOfflineReportError(error)) {
          const queued = await attempt(() => enqueueContentReport(payload, values.attachments));
          if (queued.ok) {
            toast.success(t("contentReport.queuedOffline"));
            closeSheet();
          } else {
            // Couldn't keep it for later either — the sheet stays open with the user's text.
            toast.error(t("contentReport.submitFailed"));
          }
        } else {
          toast.error(t("contentReport.submitFailed"));
        }
      }
      setSubmitting(false);
    },
    [activeRef, session?.accessToken, toast, t, closeSheet],
  );

  const contextValue = useMemo(() => ({ openReport }), [openReport]);

  return (
    <ContentReportContext.Provider value={contextValue}>
      {children}
      <ContentReportAuthGate visible={authGateVisible} onClose={() => setAuthGateVisible(false)} />
      <ContentReportSheet
        visible={activeRef != null}
        contentRef={activeRef}
        submitting={submitting}
        onSubmit={(values) => void handleSubmit(values)}
        onClose={closeSheet}
      />
    </ContentReportContext.Provider>
  );
}
