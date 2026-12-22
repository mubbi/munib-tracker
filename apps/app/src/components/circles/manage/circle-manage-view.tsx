import { CIRCLE_LIMITS } from "@munib-tracker/shared/circles";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { CircleRemovedState, useIsRemovedFromCircle } from "@/components/circles/membership-states";
import { CircleLoading, CircleRetryCard } from "@/components/circles/query-state";
import { LabeledInput } from "@/components/records/labeled-input";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { useIsOnline } from "@/hooks/use-is-online";
import { type CircleDetail, circleErrorStatus, updateCircle } from "@/lib/circles/api";
import { useCircle, useCircleMutation } from "@/lib/circles/hooks";
import {
  circleNameChanged,
  circleNameIssue,
  manageCapabilities,
  manageFailureMessage,
  normalizeCircleName,
} from "@/lib/circles/manage";
import { isTV } from "@/lib/platform/is-tv";
import { useToast } from "@/providers/toast-provider";

import { ManageInvitesSection } from "./manage-invites-section";
import { ManageJoinRequestsSection } from "./manage-join-requests-section";
import { ManageKhatmsSection } from "./manage-khatms-section";
import { ManageMembersSection } from "./manage-members-section";
import { ManageOwnershipSection } from "./manage-ownership-section";
import { ManagePublicSection } from "./manage-public-section";

/**
 * "Manage circle" body: rename, members (role / remove), pending invites and —
 * for group khatm circles — who can find the group, requests to join (D90) and
 * delete a khatm. Only managers get here
 * (`manageCapabilities`); everyone else sees a calm "only managers" state.
 * Phone / tablet / web only: on TV circles stay read-only (like invites,
 * membership and khatm actions on the circle screens).
 */
export function CircleManageView({
  circleId,
  onBack,
}: {
  circleId: string;
  /** Back to the circle (or the hub when the circle is gone). */
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const online = useIsOnline();
  const tv = isTV();
  const circle = useCircle(circleId, { enabled: !tv });
  const removed = useIsRemovedFromCircle(circleId, circle.error);

  if (tv) {
    return (
      <EmptyState
        icon={{ ios: "iphone", android: "smartphone", web: "smartphone" }}
        title={t("circles.manage.tvTitle")}
        description={t("circles.manage.tvBody")}
        actionLabel={t("circles.manage.back")}
        onAction={onBack}
        actionPreferredFocus
      />
    );
  }
  if (circle.isLoading) return <CircleLoading label={t("circles.manage.loading")} />;
  if (circle.isError && !circle.data) {
    // A former member (removed meanwhile): `NOT_A_MEMBER`, or a plain 404 for a cached circle.
    if (removed) return <CircleRemovedState circleId={circleId} />;
    // Other non-members (the circle was deleted) get a plain 404 for every circle URL.
    if (circleErrorStatus(circle.error) === 404) {
      return (
        <EmptyState
          icon={{ ios: "person.crop.circle.badge.xmark", android: "group_off", web: "group_off" }}
          title={t("circles.manage.goneTitle")}
          description={t("circles.manage.goneBody")}
          actionLabel={t("circles.manage.back")}
          onAction={onBack}
        />
      );
    }
    return (
      <CircleRetryCard
        message={online ? undefined : t("circles.manage.offline")}
        error={circle.error}
        onRetry={() => void circle.refetch()}
      />
    );
  }
  const detail = circle.data;
  if (!detail) return <CircleLoading label={t("circles.manage.loading")} />;

  const caps = manageCapabilities(detail.type, detail.myRole);
  if (!caps.canManage) {
    return (
      <EmptyState
        icon={{ ios: "lock.fill", android: "lock", web: "lock" }}
        title={t("circles.manage.notManagerTitle")}
        description={t("circles.manage.notManagerBody")}
        actionLabel={t("circles.manage.back")}
        onAction={onBack}
      />
    );
  }

  return (
    <View style={styles.stack}>
      {!online ? (
        <Callout tone="warning" testID="manage-offline">
          {t("circles.manage.offline")}
        </Callout>
      ) : null}
      {caps.canRename ? <RenameCircleCard circle={detail} disabled={!online} /> : null}
      {caps.canSetJoinMode ? <ManagePublicSection circle={detail} disabled={!online} /> : null}
      {/* Shown while the group is public, or while requests from a public spell still wait. */}
      {caps.canReviewJoinRequests &&
      (detail.visibility === "public" || (detail.pendingJoinRequests ?? 0) > 0) ? (
        <ManageJoinRequestsSection circleId={detail.id} disabled={!online} />
      ) : null}
      <ManageMembersSection circle={detail} disabled={!online} />
      {caps.canManageInvites ? (
        <ManageInvitesSection circleId={detail.id} disabled={!online} />
      ) : null}
      {caps.canDeleteKhatms ? (
        <ManageKhatmsSection circleId={detail.id} disabled={!online} />
      ) : null}
      {caps.canTransferOwnership ? (
        <ManageOwnershipSection circle={detail} disabled={!online} />
      ) : null}
    </View>
  );
}

/** Rename (managers): the server's 1–60 characters after trimming, validated on blur and submit. */
function RenameCircleCard({ circle, disabled }: { circle: CircleDetail; disabled: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [name, setName] = useState(circle.name);
  const [showIssue, setShowIssue] = useState(false);
  const rename = useCircleMutation((token, next: string) =>
    updateCircle(token, circle.id, { name: next }),
  );

  // Saved here or renamed by another manager (poll / refetch): show the current name.
  useEffect(() => {
    setName(circle.name);
    setShowIssue(false);
  }, [circle.name]);

  const issue = circleNameIssue(name);
  const error =
    showIssue && issue
      ? t(`circles.manage.rename.${issue}`, { max: CIRCLE_LIMITS.nameMaxLength })
      : undefined;

  const save = async () => {
    if (issue) {
      setShowIssue(true);
      return;
    }
    if (!circleNameChanged(name, circle.name)) return;
    try {
      await rename.mutateAsync(normalizeCircleName(name));
      toast.success(t("circles.manage.rename.saved"));
    } catch (failure) {
      toast.error(manageFailureMessage(t, failure));
    }
  };

  return (
    <Card style={styles.gap}>
      <SectionHeader
        title={t("circles.manage.rename.title")}
        icon={{ ios: "pencil", android: "edit", web: "edit" }}
      />
      <LabeledInput
        label={t("circles.manage.rename.label")}
        hint={t("circles.manage.rename.hint")}
        error={error}
        value={name}
        onChangeText={(next) => {
          setName(next);
          if (showIssue && !circleNameIssue(next)) setShowIssue(false);
        }}
        onBlur={() => setShowIssue(circleNameIssue(name) != null)}
        maxLength={CIRCLE_LIMITS.nameMaxLength}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
      <Button
        size="sm"
        variant="secondary"
        label={t("circles.manage.rename.save")}
        accessibilityHint={t("circles.manage.rename.saveHint")}
        loading={rename.isPending}
        disabled={disabled || !circleNameChanged(name, circle.name)}
        onPress={() => void save()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.four },
  gap: { gap: Spacing.two },
});
