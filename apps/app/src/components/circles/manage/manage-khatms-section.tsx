import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { CircleRetryCard } from "@/components/circles/query-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ContentState } from "@/components/ui/content-state";
import { Divider } from "@/components/ui/divider";
import { SectionHeader } from "@/components/ui/section-header";
import { Spacing } from "@/constants/theme";
import { deleteKhatm, type Khatm } from "@/lib/circles/api";
import { useCircleMutation, useKhatms } from "@/lib/circles/hooks";
import { useToast } from "@/providers/toast-provider";

import { useManageAction } from "./use-manage-action";

/**
 * Group khatm circles (owner / admin): every khatm of the group, each with a
 * destructive Delete (`DELETE …/khatms/:id` removes the khatm and all its parts).
 */
export function ManageKhatmsSection({
  circleId,
  disabled,
}: {
  circleId: string;
  /** Offline: deleting waits for a connection. */
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const khatms = useKhatms(circleId, { poll: false });
  const [deleting, setDeleting] = useState<Khatm | null>(null);
  const action = useManageAction();
  const remove = useCircleMutation((token, khatmId: string) =>
    deleteKhatm(token, circleId, khatmId),
  );
  const list = khatms.data ?? [];

  const onConfirm = async () => {
    if (!deleting) return;
    const id = deleting.id;
    await action.run(() => remove.mutateAsync(id));
    toast.success(t("circles.manage.khatms.deleted"));
  };

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("circles.manage.khatms.title")}
        icon={{ ios: "book.fill", android: "menu_book", web: "menu_book" }}
      />
      {khatms.isError && !khatms.data ? (
        // A failed read is never "No khatms yet".
        <CircleRetryCard
          message={t("circles.manage.khatms.loadError")}
          retryLabel={t("circles.common.retry")}
          onRetry={() => void khatms.refetch()}
        />
      ) : (
        <ContentState
          status={khatms.isLoading ? "loading" : list.length === 0 ? "empty" : "ready"}
          skeletonCount={2}
          loadingLabel={t("circles.manage.khatms.loading")}
          empty={{
            icon: { ios: "book", android: "menu_book", web: "menu_book" },
            title: t("circles.manage.khatms.emptyTitle"),
            description: t("circles.manage.khatms.emptyBody"),
          }}
        >
          <Card style={styles.gap}>
            {list.map((khatm, index) => (
              <Fragment key={khatm.id}>
                {index > 0 ? <Divider /> : null}
                <View style={styles.row} testID={`manage-khatm-${khatm.id}`}>
                  <View style={styles.text}>
                    <ThemedText type="smallBold">{khatm.title}</ThemedText>
                    <ThemedText type="caption" themeColor="mutedForeground">
                      {khatm.status === "completed"
                        ? t("khatmGroups.list.completed")
                        : t("khatmGroups.progress", {
                            done: khatm.doneCount,
                            total: khatm.partCount,
                          })}
                    </ThemedText>
                  </View>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={{ ios: "trash", android: "delete", web: "delete" }}
                    label={t("circles.manage.khatms.delete")}
                    accessibilityHint={t("circles.manage.khatms.deleteHint", {
                      title: khatm.title,
                    })}
                    disabled={disabled}
                    onPress={() => setDeleting(khatm)}
                  />
                </View>
              </Fragment>
            ))}
          </Card>
        </ContentState>
      )}
      <ConfirmDialog
        visible={deleting != null}
        title={t("circles.manage.khatms.confirmTitle", { title: deleting?.title ?? "" })}
        message={t("circles.manage.khatms.confirmBody")}
        confirmLabel={t("circles.manage.khatms.confirmButton")}
        destructive
        errorMessage={action.errorMessage}
        onConfirm={onConfirm}
        onClose={() => setDeleting(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  gap: { gap: Spacing.two },
  row: { flexDirection: "row", alignItems: "center", gap: Spacing.two },
  text: { flex: 1, minWidth: 0, gap: Spacing.half },
});
