import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { NavRow } from "@/components/ui/nav-row";
import { ResponsiveGrid } from "@/components/ui/responsive-grid";
import { SectionHeader } from "@/components/ui/section-header";
import { ZikrListNameSheet } from "@/components/zikr/zikr-list-name-sheet";
import { Radius, Spacing } from "@/constants/theme";
import type { KeyedRead } from "@/hooks/use-keyed-read";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { customListProgress } from "@/lib/zikr-list-progress";
import { type CustomZikrList, liveListItemCount } from "@/lib/zikr-lists";
import {
  useCustomZikrLists,
  useEnsureZikrListsLoaded,
  useZikrListsActions,
} from "@/stores/zikr-lists-store";

const LIST_ICON = {
  ios: "list.bullet",
  android: "format_list_bulleted",
  web: "format_list_bulleted",
} as const;

type MyZikrListsSectionProps = {
  /** The zikr corpus has loaded (built-in items in a list resolve). */
  ready: boolean;
  read: KeyedRead;
  counts: Record<string, number>;
};

/** Zikr hub: the user's own adhkar lists, and "New list". */
export function MyZikrListsSection({ ready, read, counts }: MyZikrListsSectionProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { colors, tokens } = useThemeTokens();
  useEnsureZikrListsLoaded();
  const lists = useCustomZikrLists();
  const { createList } = useZikrListsActions();
  const [naming, setNaming] = useState(false);

  const openList = (list: CustomZikrList) =>
    router.push({ pathname: "/zikr/list/[id]", params: { id: list.id } });

  const create = async (title: string) => {
    const list = await createList(title);
    setNaming(false);
    // Straight into editing: an empty list's next step is adding adhkar.
    router.push({ pathname: "/zikr/list/[id]", params: { id: list.id, edit: "1" } });
  };

  return (
    <View style={styles.section}>
      <SectionHeader
        title={t("zikrLists.myLists")}
        icon={LIST_ICON}
        actionLabel={lists.length > 0 ? t("zikrLists.newList") : undefined}
        actionIcon="plus"
        onActionPress={lists.length > 0 ? () => setNaming(true) : undefined}
      />
      {lists.length === 0 ? (
        <View
          style={[styles.empty, { backgroundColor: colors.muted, borderColor: tokens.hairline }]}
        >
          <ThemedText type="small" themeColor="mutedForeground">
            {t("zikrLists.emptyHint")}
          </ThemedText>
          <Button
            label={t("zikrLists.newList")}
            icon={{ ios: "plus", android: "add", web: "add" }}
            variant="secondary"
            size="sm"
            onPress={() => setNaming(true)}
            style={styles.emptyButton}
          />
        </View>
      ) : (
        <ResponsiveGrid maxColumns={2} gap={Spacing.two}>
          {lists.map((list) => {
            const progress = ready ? read(() => customListProgress(list.id, counts)) : undefined;
            const completed =
              progress != null && progress.total > 0 && progress.completed >= progress.total;
            return (
              <NavRow
                key={list.id}
                icon={LIST_ICON}
                label={list.title || t("zikrLists.listFallbackTitle")}
                subtitle={t("zikr.adhkarCount", { count: read(() => liveListItemCount(list)) })}
                badge={
                  progress && progress.total > 0
                    ? completed
                      ? t("zikr.done")
                      : t("zikrSession.progressShort", progress)
                    : undefined
                }
                completed={completed}
                onPress={() => openList(list)}
                href={`/zikr/list/${list.id}`}
              />
            );
          })}
        </ResponsiveGrid>
      )}
      <ZikrListNameSheet
        visible={naming}
        title={t("zikrLists.newListTitle")}
        confirmLabel={t("zikrLists.create")}
        onClose={() => setNaming(false)}
        onSubmit={create}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.two },
  empty: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyButton: { alignSelf: "flex-start" },
});
