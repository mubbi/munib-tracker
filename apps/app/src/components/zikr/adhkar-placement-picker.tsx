import {
  OBLIGATORY_PRAYERS,
  WITR_PRAYER,
  ZIKR_CATEGORY_IDS,
} from "@munib-tracker/shared/constants";
import type { AfterSalahPrayer, ZikrCategoryId } from "@munib-tracker/shared/types";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Chip } from "@/components/ui/chip";
import { Spacing } from "@/constants/theme";
import type { AdhkarPlacement, CustomZikrList } from "@/lib/zikr-lists";

const AFTER_SALAH_CHOICES: AfterSalahPrayer[] = [...OBLIGATORY_PRAYERS, WITR_PRAYER];

type AdhkarPlacementPickerProps = {
  value: AdhkarPlacement;
  onChange: (next: AdhkarPlacement) => void;
  /** The user's own lists (by creation order). */
  lists: CustomZikrList[];
};

function toggle<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

/**
 * "Show in": every built-in adhkar list and personal list a personal zikr
 * appears in, picked in one place. The zikr is stored once and each list points
 * at it, so editing its text updates every list — no copy per section.
 */
export function AdhkarPlacementPicker({ value, onChange, lists }: AdhkarPlacementPickerProps) {
  const { t } = useTranslation();
  const afterSalah = value.categories.includes("after_prayer");

  const setCategory = (id: ZikrCategoryId) =>
    onChange({ ...value, categories: toggle(value.categories, id) });

  return (
    <View style={styles.root} accessibilityRole="none">
      <ThemedText type="default" weight="semibold">
        {t("zikrLists.placement.title")}
      </ThemedText>
      <ThemedText type="small" themeColor="mutedForeground">
        {t("zikrLists.placement.hint")}
      </ThemedText>

      <View style={styles.chips}>
        {ZIKR_CATEGORY_IDS.map((id) => (
          <Chip
            key={id}
            label={t(`zikrCat.${id}`)}
            selected={value.categories.includes(id)}
            onPress={() => setCategory(id)}
            role="checkbox"
            variant="soft"
          />
        ))}
      </View>

      {afterSalah ? (
        <View style={styles.group}>
          <ThemedText type="smallBold">{t("zikrLists.placement.afterSalahTitle")}</ThemedText>
          <ThemedText type="small" themeColor="mutedForeground">
            {t("zikrLists.placement.afterSalahHint")}
          </ThemedText>
          <View style={styles.chips}>
            {AFTER_SALAH_CHOICES.map((prayer) => (
              <Chip
                key={prayer}
                label={t(`prayers.${prayer}`)}
                selected={value.afterSalahPrayers.includes(prayer)}
                onPress={() =>
                  onChange({
                    ...value,
                    afterSalahPrayers: toggle(value.afterSalahPrayers, prayer),
                  })
                }
                role="checkbox"
                variant="soft"
              />
            ))}
          </View>
        </View>
      ) : null}

      {lists.length > 0 ? (
        <View style={styles.group}>
          <ThemedText type="smallBold">{t("zikrLists.placement.myLists")}</ThemedText>
          <View style={styles.chips}>
            {lists.map((list) => (
              <Chip
                key={list.id}
                label={list.title || t("zikrLists.listFallbackTitle")}
                selected={value.lists.includes(list.id)}
                onPress={() => onChange({ ...value, lists: toggle(value.lists, list.id) })}
                role="checkbox"
                variant="soft"
              />
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.one, marginTop: Spacing.three },
  group: { gap: Spacing.one, marginTop: Spacing.two },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: Spacing.two, marginTop: Spacing.one },
});
