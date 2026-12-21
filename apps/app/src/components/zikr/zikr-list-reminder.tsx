import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";

import { SwitchRow } from "@/components/ui/switch-row";
import { WallClockPicker } from "@/components/ui/wall-clock-picker";
import { Spacing } from "@/constants/theme";
import { formatHhMm, parseHhMm } from "@/lib/time";

/** Suggested time when the reminder is first switched on. */
export const DEFAULT_LIST_REMINDER_TIME = "08:00";

type ZikrListReminderProps = {
  /** `HH:mm`, or undefined when the list has no daily reminder. */
  time: string | undefined;
  onChange: (time: string | undefined) => void;
};

/**
 * A list's daily reminder. The same time opens the list on the Adhkar widget
 * (until the next Fajr), so switching it off takes the list off the widget too.
 */
export function ZikrListReminder({ time, onChange }: ZikrListReminderProps) {
  const { t } = useTranslation();
  const on = time !== undefined;
  return (
    <View style={styles.root}>
      <SwitchRow
        title={t("zikrLists.reminder.title")}
        subtitle={t("zikrLists.reminder.hint")}
        value={on}
        onValueChange={(next) => onChange(next ? DEFAULT_LIST_REMINDER_TIME : undefined)}
      />
      {on ? (
        <WallClockPicker
          label={t("zikrLists.reminder.timeLabel")}
          value={parseHhMm(time)}
          onChange={(value) => onChange(formatHhMm(value.hour, value.minute))}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two, width: "100%" },
});
