import { useTranslation } from "react-i18next";

import { ThemedText } from "@/components/themed-text";
import { offerTimeLeft } from "@/lib/circles/ownership";

/** "Expires in 3 days" / "Expires within a day" for a pending ownership offer. */
export function OfferExpiry({ expiresAt, now }: { expiresAt: string; now: Date }) {
  const { t } = useTranslation();
  const left = offerTimeLeft(expiresAt, now.getTime());
  if (!left) return null;
  return (
    <ThemedText type="caption" themeColor="mutedForeground">
      {left.kind === "soon"
        ? t("circles.ownership.expiresSoon")
        : t("circles.ownership.expiresIn", { count: left.count })}
    </ThemedText>
  );
}
