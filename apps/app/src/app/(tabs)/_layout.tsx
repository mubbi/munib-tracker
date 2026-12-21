import AppTabs from "@/components/app-tabs";
import { useAdhkarDayRecorder } from "@/hooks/use-adhkar-day-recorder";
import { useAppQuickActions } from "@/hooks/use-app-quick-actions";
import { useWidgetSnapshotSync } from "@/hooks/use-widget-snapshot-sync";
import { useMarkColdStartReady } from "@/lib/boot/cold-start";
import { isTV } from "@/lib/platform/is-tv";

/**
 * Home-screen app-icon quick actions (NF-1.30), widget snapshot sync (NF-1.18)
 * and the adhkar day recorder (frozen statistics history).
 * Quick-action routing lives here (sub-layout) so cold-start shortcuts navigate correctly.
 * Quick actions are skipped on TV; the snapshot sync runs there too and feeds the
 * Android TV launcher row / Apple TV Top Shelf instead of widgets.
 */
export default function TabsLayout() {
  const tv = isTV();
  // Any tab (incl. /tracker from prayer notifications) counts as first paint.
  useMarkColdStartReady();
  useAppQuickActions(!tv);
  useWidgetSnapshotSync();
  useAdhkarDayRecorder();

  return <AppTabs />;
}
