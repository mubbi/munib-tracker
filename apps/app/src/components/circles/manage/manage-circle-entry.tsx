import type { CircleRole, CircleType } from "@munib-tracker/shared/circles";
import { type Href, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui/card";
import { NavRow } from "@/components/ui/nav-row";
import { manageCapabilities } from "@/lib/circles/manage";
import { isTV } from "@/lib/platform/is-tv";

/** `/circles/manage?circleId=…` — the one place that knows the manage route. */
export function manageCircleHref(circleId: string): Href {
  return { pathname: "/circles/manage", params: { circleId } } as Href;
}

/**
 * "Manage circle" row on a circle's screen (family, partner, group khatm).
 * Rendered only for roles the server lets manage this circle type
 * (`MANAGER_ROLES` via `manageCapabilities`), and never on TV, where circles
 * stay read-only.
 */
export function ManageCircleEntry({
  circleId,
  type,
  myRole,
}: {
  circleId: string;
  type: CircleType;
  myRole: CircleRole;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  if (isTV() || !manageCapabilities(type, myRole).canManage) return null;
  return (
    <Card padding="two">
      <NavRow
        icon={{ ios: "gearshape.fill", android: "settings", web: "settings" }}
        label={t("circles.manage.entry")}
        subtitle={t(
          type === "khatm_group"
            ? "circles.manage.entrySubtitleKhatm"
            : "circles.manage.entrySubtitle",
        )}
        onPress={() => router.push(manageCircleHref(circleId))}
      />
    </Card>
  );
}
