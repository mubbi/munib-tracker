import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { ListIndexBadge } from "@/components/ui/list-index-badge";
import { Pill } from "@/components/ui/pill";
import { Stepper } from "@/components/ui/stepper";
import { BorderWidth, Radius, Spacing } from "@/constants/theme";
import { TvLayout } from "@/constants/tv-layout";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { isTV } from "@/lib/platform/is-tv";
import { MAX_ZIKR_TARGET } from "@/lib/zikr-lists";

const REORDER_HIT = 36;
const REORDER_SIZE = 16;
const ACTION_SIZE = 16;

export type ZikrListEditorEntry = {
  /** The item id (a corpus id, or a list-scoped id). */
  id: string;
  title: string;
  /** "Added" / "My zikr" / source list — what kind of entry this is. */
  tag?: string;
  target: number;
  /** A built-in item the user hid (still listed here, dimmed). */
  hidden?: boolean;
  /** A built-in item of a built-in list: hide / show instead of remove. */
  native?: boolean;
  /** Offer "Duplicate as my own" (built-in text the user wants to change). */
  canDuplicate?: boolean;
};

type ZikrListEditorProps = {
  entries: ZikrListEditorEntry[];
  onMove: (id: string, delta: -1 | 1) => void;
  onTargetChange: (id: string, target: number) => void;
  onToggleHidden?: (id: string) => void;
  onRemove?: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onAdd: () => void;
  /** Built-in lists: "Reset to default" (hidden when nothing changed). */
  onReset?: () => void;
  /** Header slot above the rows (e.g. the list's name + rename). */
  header?: ReactNode;
};

/**
 * Edit mode for an adhkar list: reorder with up / down buttons (works with a
 * D-pad, keyboard and screen reader — no drag), set each zikr's daily target,
 * hide built-in items or remove added ones, and add more from the library.
 */
export function ZikrListEditor({
  entries,
  onMove,
  onTargetChange,
  onToggleHidden,
  onRemove,
  onDuplicate,
  onAdd,
  onReset,
  header,
}: ZikrListEditorProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      {header}
      <View style={styles.toolbar}>
        <Button
          label={t("zikrLists.addAdhkar")}
          icon={{ ios: "plus", android: "add", web: "add" }}
          size="sm"
          onPress={onAdd}
        />
        {onReset ? (
          <Button
            label={t("zikrLists.resetList")}
            icon={{ ios: "arrow.counterclockwise", android: "restart_alt", web: "restart_alt" }}
            variant="ghost"
            size="sm"
            onPress={onReset}
          />
        ) : null}
      </View>
      <ThemedText type="caption" themeColor="mutedForeground">
        {t("zikrLists.editHint")}
      </ThemedText>
      {entries.length === 0 ? (
        <EmptyState
          icon={{
            ios: "list.bullet",
            android: "format_list_bulleted",
            web: "format_list_bulleted",
          }}
          title={t("zikrLists.emptyListTitle")}
          description={t("zikrLists.emptyListDesc")}
        />
      ) : (
        entries.map((entry, index) => (
          <ZikrListEditorRow
            key={entry.id}
            entry={entry}
            index={index}
            total={entries.length}
            onMove={onMove}
            onTargetChange={onTargetChange}
            onToggleHidden={onToggleHidden}
            onRemove={onRemove}
            onDuplicate={onDuplicate}
          />
        ))
      )}
    </View>
  );
}

function ZikrListEditorRow({
  entry,
  index,
  total,
  onMove,
  onTargetChange,
  onToggleHidden,
  onRemove,
  onDuplicate,
}: {
  entry: ZikrListEditorEntry;
  index: number;
  total: number;
} & Pick<
  ZikrListEditorProps,
  "onMove" | "onTargetChange" | "onToggleHidden" | "onRemove" | "onDuplicate"
>) {
  const { t } = useTranslation();
  const { colors, tokens } = useThemeTokens();
  const tv = isTV();
  const hitTarget = tv ? TvLayout.minFocusTargetDp : undefined;
  const hidden = entry.hidden === true;

  return (
    <View
      testID={`zikr-list-editor-row-${entry.id}`}
      style={[
        styles.row,
        { backgroundColor: colors.muted, borderColor: tokens.hairline },
        hidden ? styles.rowHidden : null,
      ]}
    >
      <ListIndexBadge index={index + 1} />
      <View style={styles.body}>
        <ThemedText type="smallBold" numberOfLines={3}>
          {entry.title}
        </ThemedText>
        <View style={styles.tags}>
          {hidden ? (
            <Pill
              compact
              label={t("zikrLists.hiddenTag")}
              color={colors.mutedForeground}
              background={tokens.hairline}
            />
          ) : null}
          {entry.tag ? (
            <Pill compact label={entry.tag} color={colors.accent} background={tokens.accentSoft} />
          ) : null}
        </View>
        {hidden ? null : (
          <Stepper
            value={entry.target}
            onChange={(next) => onTargetChange(entry.id, next)}
            label={t("zikrLists.targetLabel", { title: entry.title })}
            min={1}
            max={MAX_ZIKR_TARGET}
            size="sm"
            formatValue={(value) => `×${value}`}
            valueMinWidth={56}
          />
        )}
      </View>
      <View style={styles.actions}>
        <View style={styles.reorder}>
          <IconButton
            name={{ ios: "chevron.up", android: "keyboard_arrow_up", web: "keyboard_arrow_up" }}
            size={REORDER_SIZE}
            hitTarget={REORDER_HIT}
            tintColor={colors.mutedForeground}
            accessibilityLabel={t("zikrLists.moveUpLabel", { title: entry.title })}
            disabled={index === 0}
            onPress={() => onMove(entry.id, -1)}
            style={styles.reorderBtn}
          />
          <IconButton
            name={{
              ios: "chevron.down",
              android: "keyboard_arrow_down",
              web: "keyboard_arrow_down",
            }}
            size={REORDER_SIZE}
            hitTarget={REORDER_HIT}
            tintColor={colors.mutedForeground}
            accessibilityLabel={t("zikrLists.moveDownLabel", { title: entry.title })}
            disabled={index >= total - 1}
            onPress={() => onMove(entry.id, 1)}
            style={styles.reorderBtn}
          />
        </View>
        <View style={styles.reorder}>
          {entry.native && onToggleHidden ? (
            <IconButton
              name={
                hidden
                  ? { ios: "eye", android: "visibility", web: "visibility" }
                  : { ios: "eye.slash", android: "visibility_off", web: "visibility_off" }
              }
              size={ACTION_SIZE}
              hitTarget={hitTarget}
              tintColor={colors.mutedForeground}
              accessibilityLabel={t(hidden ? "zikrLists.showLabel" : "zikrLists.hideLabel", {
                title: entry.title,
              })}
              onPress={() => onToggleHidden(entry.id)}
            />
          ) : null}
          {!entry.native && onRemove ? (
            <IconButton
              name={{ ios: "trash", android: "delete", web: "delete" }}
              size={ACTION_SIZE}
              hitTarget={hitTarget}
              tintColor={tokens.status.danger.color}
              accessibilityLabel={t("zikrLists.removeLabel", { title: entry.title })}
              haptic="warning"
              onPress={() => onRemove(entry.id)}
            />
          ) : null}
          {entry.canDuplicate && onDuplicate ? (
            <IconButton
              name={{ ios: "doc.on.doc", android: "content_copy", web: "content_copy" }}
              size={ACTION_SIZE}
              hitTarget={hitTarget}
              tintColor={colors.mutedForeground}
              accessibilityLabel={t("zikrLists.duplicateLabel", { title: entry.title })}
              onPress={() => onDuplicate(entry.id)}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two },
  toolbar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: Spacing.two },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.twoHalf,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.md,
    borderCurve: "continuous",
    borderWidth: BorderWidth.hairline,
  },
  rowHidden: { opacity: 0.6 },
  body: { flex: 1, minWidth: 0, gap: Spacing.one, alignItems: "flex-start" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.one },
  actions: { flexDirection: "row", alignItems: "center", flexShrink: 0, gap: Spacing.half },
  reorder: { flexDirection: "column", alignItems: "center", justifyContent: "center" },
  reorderBtn: { marginVertical: -6 },
});
