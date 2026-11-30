import { type Href, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { CircleDetailError } from "@/components/circles/membership-states";
import { CircleLoading } from "@/components/circles/query-state";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { EmptyState } from "@/components/ui/empty-state";
import type { CircleSummary } from "@/lib/circles/api";
import { useCircle } from "@/lib/circles/hooks";
import { goBackOrReplace } from "@/lib/navigation";
import { routeMetadata } from "@/lib/seo/route-metadata";

/** The circle's own screen (same targets as `circleHomeHref`, as a typed route). */
export function circleScreenHref(circle: Pick<CircleSummary, "id" | "type">): Href {
  switch (circle.type) {
    case "family":
      return { pathname: "/family", params: { circleId: circle.id } };
    case "partner":
      return { pathname: "/partner", params: { circleId: circle.id } };
    default:
      return { pathname: "/khatm-groups/[id]", params: { id: circle.id } };
  }
}

/**
 * `/circles/open?circleId=…` — where the circle membership notifications
 * (removed, role changed, ownership offered / changed) land. Their data is
 * only `{ circleId }`, so this reads the circle and replaces itself with the
 * family / partner / group khatm screen, or says you're no longer in it.
 */
export default function OpenCircleScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{ circleId?: string }>();
  const circleId = typeof params.circleId === "string" ? params.circleId : "";
  const circle = useCircle(circleId || undefined, { poll: false });
  const detail = circle.data;

  useEffect(() => {
    if (detail) router.replace(circleScreenHref(detail));
  }, [detail, router]);

  const back = () => goBackOrReplace(router, "/circles");

  return (
    <ScreenLayout
      eyebrow={t("circles.hub.eyebrow")}
      title={detail?.name ?? t("circles.hub.title")}
      onBack={back}
    >
      <Seo path="/circles/open" index={false} />
      {!circleId ? (
        <EmptyState
          icon={{ ios: "person.3.fill", android: "groups", web: "groups" }}
          title={t("circles.manage.goneTitle")}
          description={t("circles.manage.goneBody")}
          actionLabel={t("circles.manage.back")}
          onAction={back}
        />
      ) : circle.isError && !detail ? (
        <CircleDetailError
          circleId={circleId}
          error={circle.error}
          onRetry={() => void circle.refetch()}
        />
      ) : (
        <CircleLoading />
      )}
    </ScreenLayout>
  );
}

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/circles/open");
