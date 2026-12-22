export const dynamic = "force-dynamic";

import { Bell } from "lucide-react";
import { redirect } from "next/navigation";
import { BroadcastWizard } from "@/components/notifications/broadcast-wizard";
import { NotificationsTabNav } from "@/components/notifications/notifications-tab-nav";
import { PageShell } from "@/components/ui/shell";
import { requirePageSession } from "@/lib/auth/guards";
import { assertModuleAccess } from "@/lib/auth/module-guard";
import { getAdminEnv } from "@/lib/env";
import { countAudienceUsers } from "@/lib/notifications/broadcastAudience";
import { buildBroadcastFilterOptions } from "@/lib/notifications/broadcastFilterOptions";
import { broadcastDuplicateDraft } from "@/lib/notifications/broadcastHistory";
import { webPushAvailable } from "@/lib/notifications/pushDelivery";
import { canSendBroadcasts } from "@/lib/permissions";
import { getAdminBroadcast, getBroadcastCronHealth } from "@/lib/queries/broadcasts";
import { getAudienceDistributions } from "@/lib/queries/metrics";

type NewBroadcastPageProps = {
  searchParams: Promise<{ from?: string }>;
};

export default async function NewBroadcastPage({ searchParams }: NewBroadcastPageProps) {
  const session = await requirePageSession();
  assertModuleAccess(session.role, "/notifications");

  if (!canSendBroadcasts(session.role)) {
    redirect("/notifications/broadcasts");
  }

  const fromRaw = (await searchParams).from;
  const fromId = fromRaw && /^\d{1,9}$/.test(fromRaw) ? Number(fromRaw) : null;

  const [estimatedAllUsers, audience, cron, source] = await Promise.all([
    countAudienceUsers({ audience: "all_linked" }),
    getAudienceDistributions(),
    getBroadcastCronHealth(),
    fromId != null ? getAdminBroadcast(fromId) : Promise.resolve(null),
  ]);

  const filterOptions = buildBroadcastFilterOptions(audience);

  return (
    <PageShell
      title="New broadcast"
      moduleLabel="6"
      icon={<Bell className="h-5 w-5" />}
      description="Compose, target linked users, and send in three steps."
    >
      <NotificationsTabNav activeId="new" showNewTab />

      <BroadcastWizard
        key={source?.id ?? "new"}
        estimatedAllUsers={estimatedAllUsers}
        confirmThreshold={getAdminEnv().ADMIN_BROADCAST_CONFIRM_THRESHOLD}
        webPushConfigured={webPushAvailable()}
        filterOptions={filterOptions}
        initialDraft={source ? broadcastDuplicateDraft(source) : undefined}
        duplicatedFromId={source?.id}
        cronProblem={cron.problem}
      />
    </PageShell>
  );
}
