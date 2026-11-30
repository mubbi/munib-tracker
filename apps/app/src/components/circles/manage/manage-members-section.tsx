import { useRouter } from "expo-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { Pill } from "@/components/ui/pill";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import {
  type CircleDetail,
  type CircleMember,
  removeMember,
  updateMemberRole,
} from "@/lib/circles/api";
import { useCircleMutation } from "@/lib/circles/hooks";
import {
  type AssignableRole,
  memberManagement,
  needsTypedConfirmation,
  parentPromotionConsequence,
  removeConsequenceKey,
  roleChangeConsequenceKey,
  typedConfirmationWord,
} from "@/lib/circles/manage";
import { useToast } from "@/providers/toast-provider";

import { useManageAction } from "./use-manage-action";

type Pending =
  | { kind: "role"; member: CircleMember; role: AssignableRole }
  | { kind: "remove"; member: CircleMember };

/** A member's name in this circle (a child profile's nickname; never the account name). */
export function memberName(member: CircleMember, fallback: string): string {
  return member.child?.nickname ?? member.displayName ?? fallback;
}

/**
 * Members with the actions the server allows for each (see `lib/circles/manage.ts`):
 * change role (owner), remove (managers; a family parent, any partner and a
 * khatm admin only by the owner), and a note where nothing is offered (you,
 * the owner, a child profile, an owner-only removal). Promoting to family
 * parent names the children and needs the member's name typed to confirm.
 */
export function ManageMembersSection({
  circle,
  disabled,
}: {
  circle: CircleDetail;
  /** Offline: actions wait for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState<Pending | null>(null);
  const action = useManageAction();
  const changeRole = useCircleMutation((token, vars: { memberId: string; role: AssignableRole }) =>
    updateMemberRole(token, circle.id, vars.memberId, vars.role),
  );
  const remove = useCircleMutation((token, memberId: string) =>
    removeMember(token, circle.id, memberId),
  );
  const unnamed = t("circles.manage.members.unnamed");
  const pendingName = pending ? memberName(pending.member, unnamed) : "";
  const promotes = pending?.kind === "role" && needsTypedConfirmation(circle.type, pending.role);
  const promotion = promotes
    ? parentPromotionConsequence(circle.members, t("circles.manage.members.listSeparator"))
    : null;
  const typed =
    promotes && pending
      ? typedConfirmationWord(pending.member, t("circles.manage.members.confirm.typeFallbackWord"))
      : null;

  const onConfirm = async () => {
    if (!pending) return;
    const current = pending;
    if (current.kind === "role") {
      await action.run(() =>
        changeRole.mutateAsync({ memberId: current.member.memberId, role: current.role }),
      );
      toast.success(t("circles.manage.members.roleChanged"));
    } else {
      await action.run(() => remove.mutateAsync(current.member.memberId));
      toast.success(t("circles.manage.members.removed"));
    }
  };

  const others = circle.members.filter((m) => !m.isMe);

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("circles.manage.members.title")}
        icon={{ ios: "person.2.fill", android: "group", web: "group" }}
      />
      <Card style={styles.gap}>
        {circle.members.map((member, index) => {
          const name = memberName(member, unnamed);
          const manage = memberManagement(circle.type, circle.myRole, member);
          const isChild = member.memberKind === "child";
          return (
            <Fragment key={member.memberId}>
              {index > 0 ? <Divider /> : null}
              <View style={styles.member} testID={`manage-member-${member.memberId}`}>
                <View style={styles.nameRow}>
                  <ThemedText type="smallBold" style={styles.name}>
                    {name}
                  </ThemedText>
                  {member.isMe ? (
                    <Pill compact tone="accent" label={t("circles.manage.members.you")} />
                  ) : null}
                  <Pill compact tone="neutral" label={t(`circles.manage.roles.${member.role}`)} />
                </View>
                {manage.note ? (
                  <ThemedText type="caption" themeColor="mutedForeground">
                    {t(`circles.manage.members.note.${manage.note}`)}
                  </ThemedText>
                ) : null}
                {manage.roleTargets.length > 0 ||
                manage.canRemove ||
                (isChild && circle.type === "family") ? (
                  <View style={styles.actions}>
                    {manage.roleTargets.map((role) => (
                      <Button
                        key={role}
                        size="sm"
                        variant="secondary"
                        label={t(`circles.manage.members.makeRole.${role}`)}
                        accessibilityHint={t("circles.manage.members.makeRoleHint", { name })}
                        disabled={disabled}
                        onPress={() => setPending({ kind: "role", member, role })}
                      />
                    ))}
                    {manage.canRemove ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={{
                          ios: "person.badge.minus",
                          android: "person_remove",
                          web: "person_remove",
                        }}
                        label={t("circles.manage.members.remove")}
                        accessibilityHint={t("circles.manage.members.removeHint", { name })}
                        disabled={disabled}
                        onPress={() => setPending({ kind: "remove", member })}
                      />
                    ) : null}
                    {isChild && circle.type === "family" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        label={t("circles.manage.members.openChild")}
                        accessibilityHint={t("circles.manage.members.openChildHint", { name })}
                        onPress={() =>
                          router.push({
                            pathname: "/family/child/[childId]",
                            params: { childId: member.memberId, circleId: circle.id },
                          })
                        }
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </Fragment>
          );
        })}
        {others.length === 0 ? (
          <ThemedText type="small" themeColor="mutedForeground">
            {t("circles.manage.members.empty")}
          </ThemedText>
        ) : null}
      </Card>
      <ConfirmDialog
        visible={pending != null}
        title={
          pending?.kind === "role"
            ? t(`circles.manage.members.confirm.roleTitle.${pending.role}`, { name: pendingName })
            : t("circles.manage.members.confirm.removeTitle", { name: pendingName })
        }
        message={
          pending?.kind === "role"
            ? promotion
              ? t(promotion.key, promotion.params)
              : t(roleChangeConsequenceKey(circle.type, pending.role))
            : pending
              ? t(removeConsequenceKey(circle.type, pending.member.role))
              : undefined
        }
        // Family → parent grants the children's data: type their name to confirm.
        confirmWord={typed?.word}
        confirmWordMatch="loose"
        confirmWordLabel={
          typed
            ? typed.isName
              ? t("circles.manage.members.confirm.typeName", { name: typed.word })
              : t("circles.manage.members.confirm.typeFallback", { word: typed.word })
            : undefined
        }
        confirmWordHint={typed ? t("circles.manage.members.confirm.typeHint") : undefined}
        confirmLabel={
          pending?.kind === "role"
            ? t(`circles.manage.members.makeRole.${pending.role}`)
            : t("circles.manage.members.confirm.removeButton")
        }
        destructive={pending?.kind === "remove"}
        errorMessage={action.errorMessage}
        onConfirm={onConfirm}
        onClose={() => setPending(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
  member: { gap: Spacing.one, paddingVertical: Spacing.one },
  nameRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Spacing.two },
  name: { flexShrink: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two },
});
