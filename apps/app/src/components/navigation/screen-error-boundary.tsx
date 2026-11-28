import type { ErrorBoundaryProps } from "expo-router";
import { usePathname } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { ScreenLayout } from "@/components/screen-layout";
import { RetryCard } from "@/components/ui/retry-card";
import { useGoBack } from "@/lib/navigation";
import { classifyRequestFailure } from "@/lib/request-error";
import { resetFailedLazyComponents } from "@/lib/retryable-lazy";
import { captureAppException } from "@/lib/sentry";

/**
 * Per-screen error boundary (Expo Router SDK 58 `unstable_screenErrorBoundary`).
 * A failing screen keeps its header + back button and shows an inline retry
 * card in the body — matched to the cause (needs internet / Munib Tracker
 * server / generic) — instead of a full-screen "Something went wrong" takeover.
 * Connectivity failures are expected, so they stay out of Sentry.
 */
export function ScreenErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const goBack = useGoBack();
  const kind = classifyRequestFailure(error);

  useEffect(() => {
    if (kind === "offline") return;
    captureAppException(error, { tags: { boundary: "screen" } });
  }, [error, kind]);

  return (
    <ScreenLayout title={t("errors.screenTitle")} onBack={pathname === "/" ? undefined : goBack}>
      <RetryCard
        error={error}
        message={kind === "unknown" ? t("errors.screenBody") : undefined}
        onRetry={() => {
          resetFailedLazyComponents();
          void retry();
        }}
      />
    </ScreenLayout>
  );
}
