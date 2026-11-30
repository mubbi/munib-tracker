import type { CircleRole, FardPrayer } from "@munib-tracker/shared/circles";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { ChildCard } from "@/components/circles/child-card";
import { FardDots } from "@/components/circles/fard-dots";
import { ManageCircleEntry } from "@/components/circles/manage/manage-circle-entry";
import { CircleDetailError } from "@/components/circles/membership-states";
import { OwnershipOfferCard } from "@/components/circles/ownership/ownership-offer-card";
import { CircleLoading, CircleRetryCard } from "@/components/circles/query-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NavRow } from "@/components/ui/nav-row";
import { SectionHeader } from "@/components/ui/section-header";
import { SwitchRow } from "@/components/ui/switch-row";
import { Spacing } from "@/constants/theme";
import { useToday } from "@/hooks/use-today";
import {
  type CircleMember,
  deleteCircle,
  leaveCircle,
  updateMyMembership,
} from "@/lib/circles/api";
import {
  indexSignals,
  isFamilyParent,
  type MemberDay,
  sharingAdultMembers,
  signalWindow,
} from "@/lib/circles/family";
import {
  useChildProfiles,
  useCircle,
  useCircleAction,
  useCircleMutation,
  useCircleSignals,
  useFardStatusLog,
} from "@/lib/circles/hooks";
import { pendingTransferRefusal } from "@/lib/circles/ownership";
import { goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { requestFailureMessage } from "@/lib/request-error";
import { useToast } from "@/providers/toast-provider";

type MemberDays = Map<string, Map<string, MemberDay>>;

/**
 * Parent view of one family circle (D7): each child's five fard statuses for
 * today, adults (13+) who opted in to share, my own share switch, leave / delete.
 */
export function FamilyDashboard({ circleId }: { circleId: string }) {
  const { t } = useTranslation();
  const tv = isTV();
  const today = useToday();
  const window = signalWindow(today, 7);
  const detail = useCircle(circleId);
  const role = detail.data?.myRole;
  const parent = role ? isFamilyParent(role) : false;
  const signals = useCircleSignals(circleId, window.from, window.to);
  const index = useMemo(() => indexSignals(signals.data ?? []), [signals.data]);

  if (detail.isLoading) return <CircleLoading />;
  if (detail.isError || !detail.data) {
    return (
      <CircleDetailError
        circleId={circleId}
        error={detail.error ?? undefined}
        hadData={detail.data != null}
        onRetry={() => void detail.refetch()}
      />
    );
  }

  const members = detail.data.members;
  const me = members.find((m) => m.isMe);
  const sharingAdults = sharingAdultMembers(members);

  return (
    <View style={styles.stack}>
      {/* Only the owner and the offered member get a pending offer in the detail. */}
      {detail.data.pendingOwnershipTransfer ? <OwnershipOfferCard circle={detail.data} /> : null}
      {/* Failed signals would read as "nothing logged" dots — say so instead. */}
      {signals.isError && !signals.data ? (
        <CircleRetryCard error={signals.error} onRetry={() => void signals.refetch()} />
      ) : null}
      {parent ? (
        <FamilyChildrenSection circleId={circleId} today={today} window={window} index={index} />
      ) : null}

      {sharingAdults.length > 0 ? (
        <>
          <SectionHeader title={t("family.adultsTitle")} />
          {sharingAdults.map((m) => (
            <Card key={m.memberId} style={styles.gap}>
              <ThemedText type="smallBold">{m.displayName ?? t("family.familyMember")}</ThemedText>
              <FardDots value={index.get(m.memberId)?.get(today)?.fard ?? null} />
            </Card>
          ))}
        </>
      ) : null}

      {me && me.role === "member" ? <ShareMineCard circleId={circleId} me={me} /> : null}

      {role ? <ManageCircleEntry circleId={circleId} type="family" myRole={role} /> : null}

      {!tv && role ? <LeaveFamilyButton circleId={circleId} role={role} /> : null}
    </View>
  );
}

/** Children (parents only): today's dots (tap to log), open a child, add / invite. */
function FamilyChildrenSection({
  circleId,
  today,
  window,
  index,
}: {
  circleId: string;
  today: string;
  window: { from: string; to: string };
  index: MemberDays;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const tv = isTV();
  const children = useChildProfiles(circleId);
  const logFard = useFardStatusLog(circleId, window.from, window.to);
  const list = children.data ?? [];

  const onToggle = async (memberId: string, prayer: FardPrayer) => {
    try {
      await logFard.toggle(memberId, today, prayer);
    } catch (error) {
      toast.error(requestFailureMessage(t, error, { fallback: t("uiFeedback.actionFailed") }));
    }
  };

  return (
    <>
      <SectionHeader title={t("family.childrenTitle")} />
      {children.isLoading ? (
        <CircleLoading />
      ) : children.isError && !children.data ? (
        // A failed read is never "No children yet".
        <CircleRetryCard error={children.error} onRetry={() => void children.refetch()} />
      ) : list.length === 0 ? (
        <Card>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("family.noChildren")}
          </ThemedText>
        </Card>
      ) : (
        list.map((child) => (
          <ChildCard
            key={child.id}
            child={child}
            days={index.get(child.id)}
            today={today}
            canEdit={!tv}
            onToggle={(prayer) => void onToggle(child.id, prayer)}
            onOpen={
              tv
                ? undefined
                : () =>
                    router.push({
                      pathname: "/family/child/[childId]",
                      params: { childId: child.id, circleId },
                    })
            }
          />
        ))
      )}
      {!tv ? (
        <View style={styles.row}>
          <Button
            label={t("family.addChild")}
            onPress={() => router.push({ pathname: "/family/add-child", params: { circleId } })}
          />
          <Button
            label={t("family.invite.cta")}
            variant="secondary"
            onPress={() => router.push({ pathname: "/family/invite", params: { circleId } })}
          />
        </View>
      ) : null}
    </>
  );
}

/** Adult (13+) member: opt in / out of sharing my own five fard statuses. */
function ShareMineCard({ circleId, me }: { circleId: string; me: CircleMember }) {
  const { t } = useTranslation();
  const toast = useToast();
  const share = useCircleMutation((token, on: boolean) =>
    updateMyMembership(token, circleId, { shareFardStatus: on }),
  );

  const onShare = async (on: boolean) => {
    try {
      await share.mutateAsync(on);
    } catch (error) {
      toast.error(requestFailureMessage(t, error, { fallback: t("uiFeedback.actionFailed") }));
    }
  };

  return (
    <Card style={styles.gap}>
      <SwitchRow
        title={t("family.shareMine")}
        value={me.shareFardStatus}
        disabled={isTV() || share.isPending}
        onValueChange={(on) => void onShare(on)}
      />
      <ThemedText type="caption" themeColor="mutedForeground">
        {t("family.shareMineHint")}
      </ThemedText>
    </Card>
  );
}

/** Owner deletes the family; everyone else leaves it (both confirmed). */
function LeaveFamilyButton({ circleId, role }: { circleId: string; role: CircleRole }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const owner = role === "owner";
  const leave = useCircleAction((token) => leaveCircle(token, circleId));
  const remove = useCircleAction((token) => deleteCircle(token, circleId));

  // Async: the dialog stays open with a busy button and shows the failure inline.
  const onConfirm = async () => {
    if (owner) await remove.mutateAsync();
    else await leave.mutateAsync();
    setConfirm(false);
    goBackOrReplace(router, "/circles");
  };

  return (
    <>
      <NavRow
        tone="danger"
        icon={{
          ios: owner ? "trash" : "rectangle.portrait.and.arrow.right",
          android: owner ? "delete" : "logout",
          web: owner ? "delete" : "logout",
        }}
        label={owner ? t("family.delete") : t("family.leave")}
        onPress={() => setConfirm(true)}
      />
      <ConfirmDialog
        visible={confirm}
        title={owner ? t("family.deleteConfirmTitle") : t("family.leaveConfirmTitle")}
        message={owner ? t("family.deleteConfirmBody") : t("family.leaveConfirmBody")}
        confirmLabel={owner ? t("family.delete") : t("family.leave")}
        destructive
        // A refusal (e.g. a pending ownership offer) says why, inside the dialog.
        errorMessage={pendingTransferRefusal(t, owner ? remove.error : leave.error)}
        onConfirm={onConfirm}
        onClose={() => setConfirm(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.three },
  gap: { gap: Spacing.two },
  row: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
});
