import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import {
  type CustomAdhkarDraft,
  type CustomAdhkarFieldRefs,
  CustomAdhkarFormFields,
  EMPTY_ADHKAR_DRAFT,
  useCustomAdhkarDictation,
} from "@/components/custom-adhkar/custom-adhkar-form-fields";
import { ThemedText } from "@/components/themed-text";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Sheet } from "@/components/ui/sheet";
import { TvScrollView } from "@/components/ui/tv-scroll-view";
import { BorderWidth, Spacing } from "@/constants/theme";
import { useContentCorpus } from "@/hooks/use-content-corpus";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { createCustomAdhkarSearch, createZikrSearch } from "@/lib/search";
import { ZIKR_CORPUS } from "@/lib/zikr";
import { customRef, type ZikrListRef, zikrRef } from "@/lib/zikr-lists";
import { useToast } from "@/providers/toast-provider";
import {
  useCustomAdhkarActions,
  useCustomAdhkarList,
  useEnsureCustomAdhkarLoaded,
} from "@/stores/custom-adhkar-store";

/** Rows shown at once in a tab (search narrows the rest). */
const MAX_ROWS = 60;

type Tab = "library" | "mine" | "new";

type AddZikrSheetProps = {
  visible: boolean;
  onClose: () => void;
  /**
   * Adds the refs to the list (a ref already there is ignored by the caller).
   * A rejection means the list wasn't saved: the sheet says so.
   */
  onAdd: (refs: ZikrListRef[]) => void | Promise<void>;
  /** Refs already in the list — their row shows "Added". */
  presentRefs: ReadonlySet<string>;
};

/**
 * Add adhkar to a list: any built-in zikr (searchable library), one of the
 * user's own, or a new personal zikr written right here.
 */
export function AddZikrSheet({ visible, onClose, onAdd, presentRefs }: AddZikrSheetProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const { tokens } = useThemeTokens();
  const [tab, setTab] = useState<Tab>("library");
  const [query, setQuery] = useState("");
  useEnsureCustomAdhkarLoaded();
  const mine = useCustomAdhkarList();
  const { create } = useCustomAdhkarActions();
  const { items: library } = useContentCorpus(ZIKR_CORPUS);

  const libraryIndex = useMemo(() => createZikrSearch(library), [library]);
  const mineIndex = useMemo(() => createCustomAdhkarSearch(mine), [mine]);
  const searching = query.trim().length > 0;
  const libraryRows = (searching ? libraryIndex.search(query, MAX_ROWS) : library).slice(
    0,
    MAX_ROWS,
  );
  const mineRows = searching ? mineIndex.search(query) : mine;

  // New zikr form.
  const [draft, setDraft] = useState<CustomAdhkarDraft>(EMPTY_ADHKAR_DRAFT);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const fieldRefs: CustomAdhkarFieldRefs = useRef({});
  const dictation = useCustomAdhkarDictation(setDraft);
  const titleError =
    submitted && draft.title.trim().length === 0 ? t("customAdhkar.titleRequired") : undefined;

  const close = () => {
    dictation.stt.abort();
    setQuery("");
    setDraft(EMPTY_ADHKAR_DRAFT);
    setSubmitted(false);
    onClose();
  };

  /** Resolves `false` (after saying so) when the list couldn't be saved. */
  const addRefs = (refs: ZikrListRef[]): Promise<boolean> =>
    Promise.resolve()
      .then(() => onAdd(refs))
      .then(
        () => true,
        () => {
          toast.error(t("common.saveFailed"));
          return false;
        },
      );
  const add = (ref: ZikrListRef) => void addRefs([ref]);

  const saveNew = async () => {
    setSubmitted(true);
    if (draft.title.trim().length === 0) {
      fieldRefs.current.title?.focus();
      return;
    }
    setSaving(true);
    const created = await create(draft).catch(() => null);
    setSaving(false);
    if (!created) {
      toast.error(t("customAdhkar.saveFailed"));
      return;
    }
    // It is in My adhkar now either way, so the form clears (a retry would
    // make a second copy); only a list that took it says "Added".
    const added = await addRefs([customRef(created.id)]);
    setDraft(EMPTY_ADHKAR_DRAFT);
    setSubmitted(false);
    if (added) toast.success(t("zikrLists.addedToast", { title: created.title }));
  };

  const row = (key: string, ref: ZikrListRef, title: string, detail?: string) => {
    const added = presentRefs.has(ref);
    return (
      <View key={key} style={[styles.row, { borderBottomColor: tokens.hairline }]}>
        <View style={styles.rowText}>
          <ThemedText type="smallBold" numberOfLines={2}>
            {title}
          </ThemedText>
          {detail ? (
            <ThemedText type="caption" themeColor="mutedForeground" numberOfLines={1}>
              {detail}
            </ThemedText>
          ) : null}
        </View>
        <Button
          label={added ? t("zikrLists.added") : t("zikrLists.add")}
          accessibilityHint={
            added ? t("zikrLists.alreadyAddedHint", { title }) : t("zikrLists.addHint", { title })
          }
          icon={
            added
              ? { ios: "checkmark", android: "check", web: "check" }
              : { ios: "plus", android: "add", web: "add" }
          }
          variant={added ? "ghost" : "secondary"}
          size="sm"
          disabled={added}
          onPress={() => add(ref)}
        />
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={close}
      variant="bottom"
      title={t("zikrLists.addAdhkar")}
      scrollable={false}
      solid
    >
      <SegmentedControl
        options={[
          { id: "library", label: t("zikrLists.tabLibrary") },
          { id: "mine", label: t("zikrLists.tabMine") },
          { id: "new", label: t("zikrLists.tabNew") },
        ]}
        value={tab}
        onChange={setTab}
        accessibilityLabel={t("zikrLists.addAdhkar")}
      />
      {tab === "new" ? null : (
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t("zikr.searchPlaceholder")}
          style={styles.search}
        />
      )}
      <TvScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {tab === "library" ? (
          libraryRows.length === 0 ? (
            <EmptyState
              icon={{ ios: "magnifyingglass", android: "search", web: "search" }}
              title={t("zikr.noResults")}
            />
          ) : (
            libraryRows.map((item) =>
              row(item.id, zikrRef(item.id), item.title, t(`zikrCat.${item.categoryId}`)),
            )
          )
        ) : tab === "mine" ? (
          mineRows.length === 0 ? (
            <EmptyState
              icon={{ ios: "square.and.pencil", android: "edit_note", web: "edit_note" }}
              title={mine.length === 0 ? t("customAdhkar.emptyTitle") : t("customAdhkar.noResults")}
              description={mine.length === 0 ? t("zikrLists.mineEmptyDesc") : undefined}
            />
          ) : (
            mineRows.map((item) => row(item.id, customRef(item.id), item.title, item.reference))
          )
        ) : (
          <View style={styles.form}>
            <CustomAdhkarFormFields
              draft={draft}
              setDraft={setDraft}
              dictation={dictation}
              fieldRefs={fieldRefs}
              titleError={titleError}
              saving={saving}
              onSubmit={() => void saveNew()}
            />
            <Button
              label={t("zikrLists.saveAndAdd")}
              fullWidth
              disabled={saving}
              onPress={() => void saveNew()}
            />
          </View>
        )}
      </TvScrollView>
      <Button label={t("common.done")} variant="ghost" fullWidth onPress={close} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { marginTop: Spacing.two },
  scroll: { alignSelf: "stretch", maxHeight: 440, marginTop: Spacing.two },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    borderBottomWidth: BorderWidth.hairline,
  },
  rowText: { flex: 1, minWidth: 0, gap: Spacing.half },
  form: { paddingTop: Spacing.one, gap: Spacing.one },
});
