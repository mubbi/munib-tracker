import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { RetryCard } from "@/components/ui/retry-card";
import { Spacing } from "@/constants/theme";
import { recordReviewErrorMarker } from "@/features/reviews/lib/reviewEngagementBridge";
import { useTheme } from "@/hooks/use-theme";
import { classifyRequestFailure } from "@/lib/request-error";
import { resetFailedLazyComponents } from "@/lib/retryable-lazy";
import { captureAppException } from "@/lib/sentry";

/**
 * Full-screen fallback — only for the root boundary (a fatal crash with no
 * screen chrome left to keep). Feature / screen failures use
 * {@link InlineErrorFallback} so the user keeps the header and back button.
 */
export function ErrorFallback({ onReset }: { onReset: () => void }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <ThemedText type="title" heading={2} style={styles.centered}>
        {t("errors.title")}
      </ThemedText>
      <ThemedText themeColor="mutedForeground" style={[styles.centered, styles.body]}>
        {t("errors.body")}
      </ThemedText>
      <Button label={t("common.tryAgain")} onPress={onReset} preferredFocus style={styles.button} />
    </View>
  );
}

/**
 * Inline fallback for a failed part of a screen: a `RetryCard` in the body,
 * matched to the cause — needs internet, Munib Tracker server trouble, or
 * "This part of the app ran into a problem…".
 */
export function InlineErrorFallback({ error, onReset }: { error: unknown; onReset: () => void }) {
  const { t } = useTranslation();
  return (
    <RetryCard
      error={error}
      message={classifyRequestFailure(error) === "unknown" ? t("errors.screenBody") : undefined}
      onRetry={onReset}
    />
  );
}

interface Props {
  children: ReactNode;
  /** Optional custom fallback; receives a reset callback and the caught error. */
  fallback?: (reset: () => void, error: unknown) => ReactNode;
  /** Runs before the subtree re-mounts on retry (e.g. recreate a failed `lazy()`). */
  onReset?: () => void;
}

interface State {
  hasError: boolean;
  error: unknown;
}

/**
 * Catches render/lifecycle errors in its subtree and shows a recoverable inline
 * fallback (a retry card in place of the failed part) instead of white-screening
 * the screen. Connectivity failures (e.g. a lazy chunk that could not download
 * offline) are expected and stay out of Sentry. React has no hook equivalent,
 * so this must stay a class component.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false, error: undefined };

  static getDerivedStateFromError(error: unknown): State {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    recordReviewErrorMarker();
    if (__DEV__) {
      console.error("ErrorBoundary caught an error:", error, info.componentStack);
    }
    if (classifyRequestFailure(error) === "offline") return;
    captureAppException(error, {
      contexts: {
        react: {
          componentStack: info.componentStack ?? "",
        },
      },
    });
  }

  private readonly reset = (): void => {
    resetFailedLazyComponents();
    this.props.onReset?.();
    this.setState({ hasError: false, error: undefined });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      const { error } = this.state;
      return (
        this.props.fallback?.(this.reset, error) ?? (
          <InlineErrorFallback error={error} onReset={this.reset} />
        )
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.four,
    gap: Spacing.three,
  },
  centered: {
    textAlign: "center",
  },
  body: {
    maxWidth: 360,
  },
  button: {
    marginTop: Spacing.two,
  },
});
