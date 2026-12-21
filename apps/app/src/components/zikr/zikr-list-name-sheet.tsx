import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";

import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { TextField } from "@/components/ui/text-field";
import { Spacing } from "@/constants/theme";
import { useToast } from "@/providers/toast-provider";

/** Longest list name (keeps rows and session eyebrows on one or two lines). */
export const ZIKR_LIST_TITLE_MAX = 60;

type ZikrListNameSheetProps = {
  visible: boolean;
  /** The current name when renaming; empty for a new list. */
  initialTitle?: string;
  title: string;
  confirmLabel: string;
  onClose: () => void;
  onSubmit: (title: string) => void | Promise<void>;
};

/** Name a new adhkar list, or rename one. */
export function ZikrListNameSheet({
  visible,
  initialTitle = "",
  title,
  confirmLabel,
  onClose,
  onSubmit,
}: ZikrListNameSheetProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const [name, setName] = useState(initialTitle);
  const [submitted, setSubmitted] = useState(false);
  // One submit at a time: a double tap on Create must not make two lists.
  const [busy, setBusy] = useState(false);
  // Re-seed each time the sheet opens ("information from previous renders").
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const openKey = visible ? initialTitle : null;
  if (openKey !== openedFor) {
    setOpenedFor(openKey);
    if (visible) {
      setName(initialTitle);
      setSubmitted(false);
    }
  }

  const error = submitted && name.trim().length === 0 ? t("zikrLists.nameRequired") : undefined;

  const submit = () => {
    if (busy) return;
    setSubmitted(true);
    if (name.trim().length === 0) return;
    setBusy(true);
    Promise.resolve(onSubmit(name.trim())).then(
      () => setBusy(false),
      () => {
        setBusy(false);
        toast.error(t("common.saveFailed"));
      },
    );
  };

  return (
    <Sheet visible={visible} onClose={onClose} variant="bottom" title={title}>
      <TextField
        label={t("zikrLists.nameLabel")}
        placeholder={t("zikrLists.namePlaceholder")}
        value={name}
        onChangeText={setName}
        error={error}
        required
        maxLength={ZIKR_LIST_TITLE_MAX}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={submit}
        style={styles.field}
      />
      <Button label={confirmLabel} fullWidth loading={busy} onPress={submit} />
      <Button label={t("common.cancel")} variant="ghost" fullWidth onPress={onClose} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: Spacing.three },
});
