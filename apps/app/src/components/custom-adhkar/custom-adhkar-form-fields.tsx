import { type MutableRefObject, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, type TextInputInstance } from "react-native";

import { VoiceInputButton } from "@/components/stt/voice-input-button";
import { NumberField } from "@/components/ui/number-field";
import { TextField } from "@/components/ui/text-field";
import { Spacing } from "@/constants/theme";
import { useArabicFontFamily } from "@/hooks/use-arabic-font-family";
import { useSpeechToText } from "@/hooks/use-speech-to-text";
import { resolveArabicLineHeight } from "@/lib/reading-typography";
import { arabicTextAlign, useIsRTL } from "@/lib/rtl";
import type { SttErrorKind } from "@/lib/stt";
import { MAX_ZIKR_TARGET } from "@/lib/zikr-lists";
import { useToast } from "@/providers/toast-provider";
import type { CustomAdhkarInput } from "@/stores/custom-adhkar-store";
import { usePreferences } from "@/stores/preferences-store";

/** The text fields of a personal zikr (attachments are handled by the builder). */
export type CustomAdhkarDraft = Omit<CustomAdhkarInput, "images">;

export const EMPTY_ADHKAR_DRAFT: CustomAdhkarDraft = { title: "", arabic: "" };

type DictatableField = "arabic" | "transliteration" | "translation";

const DICTATABLE_FIELDS = new Set<string>(["arabic", "transliteration", "translation"]);

export type CustomAdhkarFieldKey = keyof Omit<CustomAdhkarDraft, "targetCount">;

/** Single-line fields chain with the return key: title → reference → save. */
const FIELD_ORDER: CustomAdhkarFieldKey[] = [
  "title",
  "arabic",
  "transliteration",
  "translation",
  "reference",
];

export type CustomAdhkarFieldRefs = MutableRefObject<
  Partial<Record<CustomAdhkarFieldKey, TextInputInstance | null>>
>;

/**
 * Dictation for the personal-zikr form (Arabic / transliteration / meaning):
 * the transcript lands in whichever field started it. `abort()` when the form
 * closes or resets.
 */
export function useCustomAdhkarDictation(
  setDraft: (update: (prev: CustomAdhkarDraft) => CustomAdhkarDraft) => void,
) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const fieldRef = useRef<DictatableField | null>(null);

  const handleError = useCallback(
    (kind: SttErrorKind) => {
      switch (kind) {
        case "permission":
          toast.warning(t("customAdhkar.stt.permissionDenied"));
          break;
        case "noSpeech":
          toast.info(t("customAdhkar.stt.couldNotHear"));
          break;
        case "unavailable":
          toast.warning(t("customAdhkar.stt.unavailable"));
          break;
        default:
          toast.error(t("customAdhkar.stt.errorGeneric"));
      }
    },
    [t, toast],
  );

  const handleTranscript = useCallback(
    (text: string) => {
      const field = fieldRef.current;
      if (!field) return;
      setDraft((prev) => ({ ...prev, [field]: text }));
    },
    [setDraft],
  );

  const stt = useSpeechToText({
    uiLocale: i18n.language ?? "en",
    onTranscript: handleTranscript,
    onError: handleError,
  });

  useEffect(() => {
    fieldRef.current = (stt.activeField as DictatableField | null) ?? null;
  }, [stt.activeField]);

  const toggle = (key: DictatableField, current: string) => {
    if (stt.listening && stt.activeField === key) {
      stt.stop();
      return;
    }
    fieldRef.current = key;
    void stt.start(key, current, key === "arabic" ? "arabic" : "other");
  };

  return { stt, toggle };
}

export type CustomAdhkarDictation = ReturnType<typeof useCustomAdhkarDictation>;

type CustomAdhkarFormFieldsProps = {
  draft: CustomAdhkarDraft;
  setDraft: (update: (prev: CustomAdhkarDraft) => CustomAdhkarDraft) => void;
  dictation: CustomAdhkarDictation;
  fieldRefs: CustomAdhkarFieldRefs;
  titleError?: string;
  /** Disables dictation while saving. */
  saving?: boolean;
  /** Return key on the last single-line field. */
  onSubmit: () => void;
};

/**
 * The personal-zikr fields — title, Arabic, transliteration, meaning, reference
 * and daily repetitions — shared by the adhkar builder and "New zikr" inside a list.
 */
export function CustomAdhkarFormFields({
  draft,
  setDraft,
  dictation,
  fieldRefs,
  titleError,
  saving = false,
  onSubmit,
}: CustomAdhkarFormFieldsProps) {
  const { t } = useTranslation();
  const { fontPrefs } = usePreferences();
  const arabicFontFamily = useArabicFontFamily();
  const arabicInputLineHeight = resolveArabicLineHeight(20, fontPrefs.arabic.family);
  const rtl = useIsRTL();
  const { stt, toggle } = dictation;

  const focusNext = (key: CustomAdhkarFieldKey) => {
    const next = FIELD_ORDER[FIELD_ORDER.indexOf(key) + 1];
    if (next) fieldRefs.current[next]?.focus();
    else onSubmit();
  };

  const input = (
    key: CustomAdhkarFieldKey,
    labelKey: string,
    opts?: { multiline?: boolean; rtl?: boolean; required?: boolean },
  ) => {
    const dictatable = DICTATABLE_FIELDS.has(key);
    const listeningHere = stt.listening && stt.activeField === key;
    const last = FIELD_ORDER.indexOf(key) === FIELD_ORDER.length - 1;

    return (
      <TextField
        ref={(node) => {
          fieldRefs.current[key] = node;
        }}
        label={t(labelKey)}
        required={opts?.required}
        optional={!opts?.required}
        error={key === "title" ? titleError : undefined}
        value={draft[key] ?? ""}
        onChangeText={(v) => {
          if (stt.listening && stt.activeField === key) stt.abort();
          setDraft((prev) => ({ ...prev, [key]: v }));
        }}
        multiline={opts?.multiline}
        returnKeyType={opts?.multiline ? "default" : last ? "done" : "next"}
        onSubmitEditing={opts?.multiline ? undefined : () => focusNext(key)}
        blurOnSubmit={!opts?.multiline && last}
        style={styles.field}
        inputStyle={
          opts?.rtl
            ? [
                styles.inputRtl,
                {
                  fontFamily: arabicFontFamily,
                  lineHeight: arabicInputLineHeight,
                  textAlign: arabicTextAlign(rtl),
                },
              ]
            : undefined
        }
        trailing={
          dictatable && stt.available ? (
            <VoiceInputButton
              listening={!!listeningHere}
              level={stt.level}
              accessibilityLabel={
                listeningHere ? t("customAdhkar.stt.stopDictate") : t("customAdhkar.stt.dictate")
              }
              accessibilityHint={listeningHere ? t("customAdhkar.stt.listening") : undefined}
              disabled={saving}
              onPress={() => toggle(key as DictatableField, draft[key] ?? "")}
              size="sm"
            />
          ) : undefined
        }
      />
    );
  };

  return (
    <>
      {input("title", "customAdhkar.field.title", { required: true })}
      {input("arabic", "customAdhkar.field.arabic", { multiline: true, rtl: true })}
      {input("transliteration", "customAdhkar.field.transliteration", { multiline: true })}
      {input("translation", "customAdhkar.field.translation", { multiline: true })}
      {input("reference", "customAdhkar.field.reference")}
      <NumberField
        label={t("customAdhkar.field.targetCount")}
        optional
        helperText={t("customAdhkar.field.targetCountHint")}
        value={draft.targetCount}
        onChangeValue={(value) => setDraft((prev) => ({ ...prev, targetCount: value }))}
        maxFractionDigits={0}
        min={1}
        max={MAX_ZIKR_TARGET}
        placeholder="1"
        style={styles.field}
      />
    </>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: Spacing.three },
  inputRtl: { writingDirection: "rtl", fontSize: 20 },
});
