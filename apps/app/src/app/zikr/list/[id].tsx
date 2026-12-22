import type { ZikrItem } from "@munib-tracker/shared/types";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ScreenLayout } from "@/components/screen-layout";
import { Seo } from "@/components/seo/seo";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { ContentState } from "@/components/ui/content-state";
import { EmptyState } from "@/components/ui/empty-state";
import { ProgressBar } from "@/components/ui/progress-bar";
import { RetryCard } from "@/components/ui/retry-card";
import { TvUndoButton } from "@/components/ui/tv-undo-button";
import { AddZikrSheet } from "@/components/zikr/add-zikr-sheet";
import {
  useCustomListEditing,
  useZikrListSaveGuard,
} from "@/components/zikr/use-zikr-list-editing";
import { ZikrListEditor } from "@/components/zikr/zikr-list-editor";
import { ZikrListNameSheet } from "@/components/zikr/zikr-list-name-sheet";
import { ZikrListReminder } from "@/components/zikr/zikr-list-reminder";
import { ZikrRow } from "@/components/zikr/zikr-row";
import { Radius, Spacing } from "@/constants/theme";
import { trackReviewInteraction } from "@/features/reviews/lib/reviewEngagementBridge";
import { useAdhkarClock } from "@/hooks/use-adhkar-clock";
import { useAdhkarDayCounts } from "@/hooks/use-adhkar-day-counts";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { useUndoToast } from "@/hooks/use-undo-toast";
import {
  completeAllEntries,
  customListScope,
  firstPendingIndex,
  sessionItems,
  sessionItemTarget,
  sessionProgress,
} from "@/lib/adhkar-session";
import { firstParam, goBackOrReplace } from "@/lib/navigation";
import { isTV } from "@/lib/platform/is-tv";
import { routeMetadata } from "@/lib/seo/route-metadata";
import { ZIKR_CORPUS } from "@/lib/zikr";
import { zikrListRowProgress } from "@/lib/zikr-list-progress";
import { parseScopedZikrId } from "@/lib/zikr-lists";
import {
  useCustomZikrList,
  useEnsureZikrListsLoaded,
  useZikrListsActions,
  useZikrListsRead,
  useZikrListsReady,
} from "@/stores/zikr-lists-store";

/**
 * One of the user's own adhkar lists: today's progress, its adhkar (each with
 * its own daily target) and a guided session through them. Edit mode renames,
 * reorders, sets targets, adds and removes adhkar, or deletes the list.
 */
export default function CustomZikrListScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const params = useLocalSearchParams<{ id: string | string[]; edit?: string | string[] }>();
  const listId = firstParam(params.id) ?? "";
  useEnsureZikrListsLoaded();
  const listsReady = useZikrListsReady();
  const list = useCustomZikrList(listId);
  const { editList, deleteList, restoreList } = useZikrListsActions();
  const undoToast = useUndoToast();
  const guard = useZikrListSaveGuard();
  const {
    ready: corpusReady,
    failed: corpusFailed,
    error: corpusError,
    retry: retryCorpus,
  } = useContentCorpus(ZIKR_CORPUS);
  const read = useZikrListsRead(corpusReady);
  const clock = useAdhkarClock();
  const day = useAdhkarDayCounts(clock.date);
  const counts = day.counts;

  const tv = isTV();
  const [editing, setEditing] = useState(() => firstParam(params.edit) === "1");
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const editingList = useCustomListEditing(list, read);

  const scope = useMemo(() => customListScope(listId), [listId]);
  const items = useMemo(
    () => (corpusReady ? read(() => sessionItems(scope)) : []),
    [corpusReady, read, scope],
  );
  const progress = useMemo(() => sessionProgress(items, counts, scope), [counts, items, scope]);
  const allDone = progress.total > 0 && progress.completed >= progress.total;
  const started = progress.completed > 0 || progress.remainingReps < totalReps(items, scope);

  const openSession = (startId?: string) => {
    const start = startId ?? items[firstPendingIndex(items, counts, scope)]?.id;
    router.push({
      pathname: "/zikr/session/[category]",
      params: { category: "anytime", list: listId, ...(start ? { start } : {}) },
    });
  };

  const openInfo = (id: string) => {
    // A built-in zikr shows its sources; a personal one opens My Adhkar.
    if (parseScopedZikrId(id)?.kind === "custom") router.push("/adhkar-builder");
    else router.push({ pathname: "/zikr/detail/[id]", params: { id } });
  };

  const performDelete = () => {
    if (!list) return;
    const removed = list;
    guard(
      undoToast.run({
        do: async () => {
          await deleteList(removed.id);
          goBackOrReplace(router, "/zikr");
        },
        undo: () => guard(restoreList(removed)),
        messageKey: "zikrLists.deletedToast",
        messageOptions: { title: removed.title },
      }),
    );
  };

  const title = list?.title || t("zikrLists.listFallbackTitle");
  const sessionLabel = allDone
    ? t("zikrSession.reviewSet")
    : started
      ? t("zikrSession.continueSet", { remaining: progress.total - progress.completed })
      : t("zikrSession.startSet");

  const renderRow = (item: ZikrItem, index: number) => {
    const row = zikrListRowProgress(item, counts);
    return (
      <ZikrRow
        key={item.id}
        item={item}
        index={index + 1}
        target={sessionItemTarget(item, scope)}
        onPress={(id) => openSession(id)}
        onInfo={openInfo}
        completed={row.completed}
        progressLabel={row.progressLabel}
      />
    );
  };

  const body = !listsReady ? (
    <ContentState status="loading" skeleton="rows" loadingLabel={t("zikr.loadingAdhkar")} />
  ) : !list ? (
    <EmptyState
      icon={{ ios: "questionmark.circle", android: "help", web: "help" }}
      title={t("zikrLists.notFoundTitle")}
      description={t("zikrLists.notFoundDesc")}
      actionLabel={t("zikr.browseAdhkar")}
      onAction={() => router.replace("/zikr")}
    />
  ) : corpusFailed ? (
    <RetryCard error={corpusError} onRetry={retryCorpus} />
  ) : !corpusReady ? (
    <ContentState status="loading" skeleton="rows" loadingLabel={t("zikr.loadingAdhkar")} />
  ) : editing ? (
    <ZikrListEditor
      entries={editingList.entries}
      onMove={editingList.move}
      onTargetChange={editingList.setTarget}
      onRemove={editingList.remove}
      onDuplicate={(id) => void editingList.duplicate(id)}
      onAdd={() => setAdding(true)}
      header={
        <View style={styles.editHeader}>
          <Button
            label={t("zikrLists.doneEditing")}
            icon={{ ios: "checkmark", android: "check", web: "check" }}
            onPress={() => setEditing(false)}
          />
          <Button
            label={t("zikrLists.rename")}
            icon={{ ios: "pencil", android: "edit", web: "edit" }}
            variant="secondary"
            size="sm"
            onPress={() => setRenaming(true)}
          />
          <Button
            label={t("zikrLists.deleteList")}
            icon={{ ios: "trash", android: "delete", web: "delete" }}
            variant="destructive"
            size="sm"
            onPress={() => setConfirmDelete(true)}
          />
          {/* TV has no reminders or widgets to show the list on. */}
          {list && !tv ? (
            <ZikrListReminder
              time={list.reminderTime}
              onChange={(time) =>
                guard(
                  editList(list.id, ({ reminderTime: _previous, ...draft }) =>
                    time ? { ...draft, reminderTime: time } : draft,
                  ),
                )
              }
            />
          ) : null}
        </View>
      }
    />
  ) : (
    <View style={styles.stack}>
      {items.length > 0 ? (
        <View style={[styles.sessionCard, { backgroundColor: colors.muted }]}>
          <ThemedText type="caption" themeColor="mutedForeground">
            {t("zikr.afterSalahProgress", {
              completed: progress.completed,
              total: progress.total,
            })}
          </ThemedText>
          <ProgressBar
            value={progress.total > 0 ? progress.completed / progress.total : 0}
            accessibilityLabel={t("a11yProgress.adhkarSession")}
            height={4}
            color={allDone ? tokens.status.success.color : undefined}
          />
          <Button
            label={sessionLabel}
            icon={
              allDone
                ? { ios: "checkmark.seal.fill", android: "verified", web: "verified" }
                : { ios: "play.fill", android: "play_arrow", web: "play_arrow" }
            }
            variant={allDone ? "secondary" : "primary"}
            onPress={() => openSession()}
            fullWidth
          />
          {!allDone ? (
            <Button
              label={t("zikrSession.markAll")}
              variant="ghost"
              size="sm"
              icon={{ ios: "checkmark.circle", android: "task_alt", web: "task_alt" }}
              accessibilityHint={t("zikrSession.markAllHint")}
              onPress={() => setConfirmAll(true)}
              style={styles.markAll}
            />
          ) : null}
        </View>
      ) : null}
      <Button
        label={t("zikrLists.editList")}
        icon={{ ios: "slider.horizontal.3", android: "tune", web: "tune" }}
        variant="ghost"
        size="sm"
        onPress={() => setEditing(true)}
        style={styles.editButton}
      />
      {items.length === 0 ? (
        <EmptyState
          icon={{
            ios: "list.bullet",
            android: "format_list_bulleted",
            web: "format_list_bulleted",
          }}
          title={t("zikrLists.emptyListTitle")}
          description={t("zikrLists.emptyListDesc")}
          actionLabel={t("zikrLists.addAdhkar")}
          onAction={() => {
            setEditing(true);
            setAdding(true);
          }}
        />
      ) : (
        items.map(renderRow)
      )}
    </View>
  );

  return (
    <ScreenLayout
      eyebrow={t("zikrLists.myLists")}
      title={title}
      subtitle={list ? t("zikr.adhkarCount", { count: items.length }) : undefined}
      onBack={() => goBackOrReplace(router, "/zikr")}
    >
      <Seo path={`/zikr/list/${listId}`} title={title} index={false} />
      {/* TV: toasts take no focus — the Undo lives on the page (B-04). */}
      <TvUndoButton controller={undoToast} />
      {body}
      <AddZikrSheet
        visible={adding}
        onClose={() => setAdding(false)}
        onAdd={editingList.add}
        presentRefs={editingList.presentRefs}
      />
      <ZikrListNameSheet
        visible={renaming}
        initialTitle={list?.title}
        title={t("zikrLists.renameTitle")}
        confirmLabel={t("common.save")}
        onClose={() => setRenaming(false)}
        onSubmit={async (name) => {
          if (list) await editList(list.id, (draft) => ({ ...draft, title: name }));
          setRenaming(false);
        }}
      />
      <ConfirmDialog
        visible={confirmDelete}
        title={t("zikrLists.deleteConfirmTitle")}
        message={t("zikrLists.deleteConfirmMessage", { title })}
        confirmLabel={t("zikrLists.deleteList")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={performDelete}
        onClose={() => setConfirmDelete(false)}
      />
      <ConfirmDialog
        visible={confirmAll}
        title={t("zikrSession.confirmAllTitle")}
        message={t("zikrSession.confirmAllMessage", { set: title })}
        confirmLabel={t("zikrSession.markAll")}
        onConfirm={() => {
          void day.setCounts(completeAllEntries(items, scope));
          trackReviewInteraction("mark_zikr");
        }}
        onClose={() => setConfirmAll(false)}
      />
    </ScreenLayout>
  );
}

/** Recitations a list asks for in all (any count below it means it was started). */
function totalReps(items: ZikrItem[], scope: ReturnType<typeof customListScope>): number {
  return items.reduce((sum, item) => sum + sessionItemTarget(item, scope), 0);
}

const styles = StyleSheet.create({
  stack: { gap: Spacing.two },
  sessionCard: {
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
  },
  markAll: { alignSelf: "flex-start", marginStart: -Spacing.two },
  editButton: { alignSelf: "flex-end" },
  editHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Spacing.two },
});

/** Static web <head> from the SEO registry (see src/lib/seo/route-metadata.ts). */
export const generateMetadata = routeMetadata("/zikr/list/[id]");
