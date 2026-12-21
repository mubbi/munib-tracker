import type { RemoteConfigBannerSeverity } from "@munib-tracker/shared/remote-config";
import { useTranslation } from "react-i18next";
import type { StyleProp, ViewStyle } from "react-native";

import { Callout, type CalloutTone } from "@/components/ui/callout";
import { dismissRemoteBanner, useRemoteBanner } from "@/lib/remote-config";

const TONE: Record<RemoteConfigBannerSeverity, CalloutTone> = {
  info: "info",
  warning: "warning",
  critical: "danger",
};

/**
 * D85: the ops banner (service notice / maintenance) at the top of Home. Info
 * and warning banners can be dismissed (until ops publish a new one); a
 * critical banner stays while it is live. The message is ops-authored text.
 */
export function RemoteConfigBanner({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const banner = useRemoteBanner();
  if (!banner) return null;
  const dismissible = banner.severity !== "critical";
  return (
    <Callout
      testID="remote-config-banner"
      tone={TONE[banner.severity]}
      title={t(`remoteConfig.banner.title.${banner.severity}`)}
      action={
        dismissible
          ? { label: t("common.dismiss"), onPress: () => dismissRemoteBanner(banner.id) }
          : undefined
      }
      style={style}
    >
      {banner.message}
    </Callout>
  );
}
