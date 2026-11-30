import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { OpenInAppBanner } from "@/components/app-links/open-in-app-banner";
import { JoinNearbyButton } from "@/components/circles/nearby/nearby-join-sheet";
import { ScreenLayout } from "@/components/screen-layout";
import { TextField } from "@/components/self-review/text-field";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { UnavailableOnDevice } from "@/components/ui/unavailable-on-device";
import { Spacing } from "@/constants/theme";
import { circleErrorStatus, redeemChildLink } from "@/lib/circles/api";
import { saveChildSession, useChildSession } from "@/lib/circles/child-session";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { classifyRequestFailure, requestFailureMessage } from "@/lib/request-error";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { useAuth } from "@/providers/auth-provider";

const LINK_TOKEN_RE = /^mtl_[A-Za-z0-9_-]{16,64}$/;

/**
 * Child device: redeem the parent's one-time QR (5-minute token) for a scoped
 * child session. Opened from the QR (the phone camera opens the App Link
 * `…/kids/link?token=mtl_…`) or by pasting the token. No email, no password.
 *
 * Redeeming turns this whole device into a child device (`ChildDeviceGuard`
 * keeps it in kids mode) tied to whichever family minted the token, so it never
 * happens on link open: anyone can create a family and send
 * `…/kids/link?token=…`. A token that arrived in the URL — App Link, custom
 * scheme or the deferred install-referrer / paste link, which all land here —
 * first shows what will happen, and only the "Link this device" tap redeems it.
 * Cancel leaves without writing anything (same rule as `tv-pair.tsx` and
 * `circle/join/[code].tsx`).
 */
export default function KidsLinkScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = useChildSession();
  const { isAuthenticated, isGuest } = useAuth();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const fromLink = (Array.isArray(params.token) ? params.token[0] : params.token) ?? "";
  const linkToken = LINK_TOKEN_RE.test(fromLink) ? fromLink : null;
  const [token, setToken] = useState(fromLink);
  const [status, setStatus] = useState<"idle" | "linking" | "error">("idle");
  // A token from a link waits for an explicit confirm (never redeemed on open).
  const [confirming, setConfirming] = useState(linkToken !== null);
  // Boxed so the message is picked at render (follows a locale switch).
  const [linkFailure, setLinkFailure] = useState<{ error: unknown } | null>(null);
  const valid = LINK_TOKEN_RE.test(token.trim());

  // A second link opened while this screen is mounted asks again for its own token.
  useEffect(() => {
    if (!linkToken) return;
    setToken(linkToken);
    setStatus("idle");
    setConfirming(true);
  }, [linkToken]);

  /**
   * Too many tries → wait; no connection / Munib Tracker server down → say so
   * (the code may still be fine); any other API answer → the code didn't work;
   * a non-API failure (e.g. saving the session) → generic retry.
   */
  const linkFailureMessage = (error: unknown): string => {
    const code = circleErrorStatus(error);
    if (code === 429) return t("kids.link.rateLimited");
    if (classifyRequestFailure(error) !== "unknown") return requestFailureMessage(t, error);
    return code === 0 ? t("uiFeedback.actionFailed") : t("kids.link.error");
  };

  const redeem = async (value: string) => {
    setStatus("linking");
    try {
      const result = await redeemChildLink(value.trim());
      await saveChildSession(result.childToken, result.child);
      router.replace("/kids");
    } catch (error) {
      setLinkFailure({ error });
      setStatus("error");
      // The form below shows why and keeps the code for a retry.
      setConfirming(false);
    }
  };

  /**
   * Nothing was redeemed or stored: leave, and the token goes with the route —
   * back to where the link was opened from, else Home (not the kids hub).
   */
  const cancelLink = () => {
    setConfirming(false);
    if (router.canDismiss()) router.back();
    else router.replace("/");
  };

  return (
    <ScreenLayout
      eyebrow={t("kids.eyebrow")}
      title={t("kids.link.title")}
      subtitle={t("kids.link.subtitle")}
      onBack={() => goBackOrReplace(router, "/")}
    >
      <Seo path="/kids/link" index={false} />
      <View style={styles.stack}>
        {isTV() ? (
          <UnavailableOnDevice description={t("kids.tvUnavailable")} fallbackHref="/kids" />
        ) : session.token ? (
          <Card style={styles.gap}>
            <ThemedText type="small">{t("kids.link.already")}</ThemedText>
            <Button label={t("kids.link.open")} onPress={() => router.replace("/kids")} />
          </Card>
        ) : (
          <>
            {linkToken && status === "idle" ? (
              <OpenInAppBanner path={`/kids/link?token=${encodeURIComponent(linkToken)}`} />
            ) : null}
            {linkToken && confirming ? (
              <Card style={styles.gap}>
                <ThemedText type="subtitle">{t("kids.link.confirmTitle")}</ThemedText>
                <ThemedText type="small" themeColor="mutedForeground">
                  {t("kids.link.confirmBody")}
                </ThemedText>
                {isAuthenticated && !isGuest ? (
                  <ThemedText type="small">{t("kids.link.confirmSignedIn")}</ThemedText>
                ) : null}
                <ThemedText type="small" themeColor="mutedForeground">
                  {t("kids.link.confirmTrust")}
                </ThemedText>
                <Button
                  label={t("kids.link.confirmCta")}
                  loading={status === "linking"}
                  disabled={status === "linking"}
                  onPress={() => void redeem(linkToken)}
                />
                <Button
                  label={t("common.cancel")}
                  variant="secondary"
                  disabled={status === "linking"}
                  onPress={cancelLink}
                />
              </Card>
            ) : (
              <Card style={styles.gap}>
                <ThemedText type="small" themeColor="mutedForeground">
                  {t("kids.link.howTo")}
                </ThemedText>
                <TextField
                  label={t("kids.link.tokenLabel")}
                  value={token}
                  onChangeText={setToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {status === "error" ? (
                  <ThemedText type="small" themeColor="mutedForeground">
                    {linkFailureMessage(linkFailure?.error)}
                  </ThemedText>
                ) : null}
                <Button
                  label={status === "linking" ? t("circles.common.working") : t("kids.link.cta")}
                  disabled={!valid || status === "linking"}
                  onPress={() => void redeem(token)}
                />
                {/* NF-3.25: find the parent's phone over Bluetooth; the parent approves (D42). */}
                <JoinNearbyButton purpose="child_link" />
                <ThemedText type="caption" themeColor="mutedForeground">
                  {t("kids.link.privacy")}
                </ThemedText>
              </Card>
            )}
          </>
        )}
      </View>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.three },
  gap: { gap: Spacing.two },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/kids/link");
