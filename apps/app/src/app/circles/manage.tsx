import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

import { CircleManageView } from "@/components/circles/manage/circle-manage-view";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { EmptyState } from "@/components/ui/empty-state";
import { circleHomeHref } from "@/lib/circles/family";
import { useCircle } from "@/lib/circles/hooks";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";

/**
 * `/circles/manage?circleId=…` — rename a circle, change member roles, remove
 * members, revoke pending invites and (group khatm) delete a khatm. Opened from
 * the "Manage circle" row on the family, partner and group khatm screens.
 */
export default function ManageCircleScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ circleId?: string }>();
  const circleId = typeof params.circleId === "string" ? params.circleId : undefined;
  // Shares the view's query (same key): only the title and the back target read it here.
  const circle = useCircle(circleId, { enabled: !isTV() });
  const detail = circle.data;
  const back = () =>
    goBackOrReplace(router, (detail ? circleHomeHref(detail) : "/circles") as Href);

  return (
    <ScreenLayout
      eyebrow={t("circles.manage.entry")}
      title={detail?.name ?? t("circles.manage.entry")}
      onBack={back}
    >
      <Seo path="/circles/manage" index={false} />
      {circleId ? (
        <CircleManageView key={circleId} circleId={circleId} onBack={back} />
      ) : (
        <EmptyState
          icon={{ ios: "person.3.fill", android: "groups", web: "groups" }}
          title={t("circles.manage.goneTitle")}
          description={t("circles.manage.goneBody")}
          actionLabel={t("circles.manage.back")}
          onAction={back}
        />
      )}
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/circles/manage");
