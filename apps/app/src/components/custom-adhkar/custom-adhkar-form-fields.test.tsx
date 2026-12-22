import { act, fireEvent, screen } from "@testing-library/react-native";
import { useRef, useState } from "react";

import {
  type CustomAdhkarDraft,
  type CustomAdhkarFieldRefs,
  CustomAdhkarFormFields,
  EMPTY_ADHKAR_DRAFT,
  useCustomAdhkarDictation,
} from "@/components/custom-adhkar/custom-adhkar-form-fields";
import i18n from "@/i18n";
import { defined } from "@/test-support/assert";
import {
  mockStt,
  mockSttOptions,
  resetSpeechToTextMock,
} from "@/test-support/mocks/speech-to-text";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/hooks/use-speech-to-text",
  () => require("@/test-support/mocks/speech-to-text").speechToTextMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const t = i18n.t.bind(i18n);
const label = (field: string) => t(`customAdhkar.field.${field}`);
const dictate = () => t("customAdhkar.stt.dictate");

let refs: CustomAdhkarFieldRefs | null = null;
let latestDraft: CustomAdhkarDraft = EMPTY_ADHKAR_DRAFT;

function Form({
  initial = EMPTY_ADHKAR_DRAFT,
  onSubmit = jest.fn(),
  titleError,
  saving,
}: {
  initial?: CustomAdhkarDraft;
  onSubmit?: () => void;
  titleError?: string;
  saving?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const fieldRefs: CustomAdhkarFieldRefs = useRef({});
  refs = fieldRefs;
  latestDraft = draft;
  const dictation = useCustomAdhkarDictation(setDraft);
  return (
    <CustomAdhkarFormFields
      draft={draft}
      setDraft={setDraft}
      dictation={dictation}
      fieldRefs={fieldRefs}
      titleError={titleError}
      saving={saving}
      onSubmit={onSubmit}
    />
  );
}

beforeEach(() => {
  resetSpeechToTextMock();
  resetToastMock();
  refs = null;
  latestDraft = EMPTY_ADHKAR_DRAFT;
});

describe("CustomAdhkarFormFields", () => {
  it("writes each typed field and the repetitions into the draft", async () => {
    await renderWithTheme(<Form />);
    await fireEvent.changeText(screen.getByLabelText(label("title")), "Morning");
    await fireEvent.changeText(screen.getByLabelText(label("arabic")), "سبحان الله");
    await fireEvent.changeText(screen.getByLabelText(label("transliteration")), "SubhanAllah");
    await fireEvent.changeText(screen.getByLabelText(label("translation")), "Glory be to Allah");
    await fireEvent.changeText(screen.getByLabelText(label("reference")), "Muslim");
    await fireEvent.changeText(screen.getByLabelText(label("targetCount")), "33");

    expect(latestDraft).toEqual({
      title: "Morning",
      arabic: "سبحان الله",
      transliteration: "SubhanAllah",
      translation: "Glory be to Allah",
      reference: "Muslim",
      targetCount: 33,
    });
    expect(screen.getByDisplayValue("Muslim")).toBeTruthy();
  });

  it("shows the title error on the title field", async () => {
    await renderWithTheme(<Form titleError={t("customAdhkar.titleRequired")} />);
    expect(screen.getByText(t("customAdhkar.titleRequired"))).toBeTruthy();
  });

  it("moves from the title to the Arabic field on return", async () => {
    await renderWithTheme(<Form />);
    const arabic = defined(refs?.current.arabic, "arabic input");
    const focus = jest.spyOn(arabic, "focus");
    await fireEvent(screen.getByLabelText(label("title")), "submitEditing");
    expect(focus).toHaveBeenCalled();
  });

  it("submits the form from the last single-line field", async () => {
    const onSubmit = jest.fn();
    await renderWithTheme(<Form onSubmit={onSubmit} />);
    await fireEvent(screen.getByLabelText(label("reference")), "submitEditing");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("offers dictation on the Arabic, transliteration and meaning fields only", async () => {
    await renderWithTheme(<Form />);
    expect(screen.getAllByRole("button", { name: dictate() })).toHaveLength(3);
  });

  it("hides dictation when speech recognition is unavailable", async () => {
    mockStt.available = false;
    await renderWithTheme(<Form />);
    expect(screen.queryByRole("button", { name: dictate() })).toBeNull();
  });

  it("starts Arabic dictation in Arabic and others in the UI language", async () => {
    await renderWithTheme(
      <Form initial={{ ...EMPTY_ADHKAR_DRAFT, arabic: "سبحان", translation: "Glory" }} />,
    );
    const [arabic, , translation] = screen.getAllByRole("button", { name: dictate() });
    await fireEvent.press(defined(arabic, "arabic mic"));
    await fireEvent.press(defined(translation, "translation mic"));

    expect(mockStt.start).toHaveBeenNthCalledWith(1, "arabic", "سبحان", "arabic");
    expect(mockStt.start).toHaveBeenNthCalledWith(2, "translation", "Glory", "other");
    expect(mockSttOptions().uiLocale).toBe(i18n.language);
  });

  it("puts the transcript in the field that started dictation", async () => {
    await renderWithTheme(<Form />);
    const [, transliteration] = screen.getAllByRole("button", { name: dictate() });
    await fireEvent.press(defined(transliteration, "transliteration mic"));
    await act(async () => mockSttOptions().onTranscript("Alhamdulillah"));

    expect(screen.getByDisplayValue("Alhamdulillah")).toBeTruthy();
    expect(latestDraft.transliteration).toBe("Alhamdulillah");
  });

  it("ignores a transcript when no field is dictating", async () => {
    await renderWithTheme(<Form />);
    await act(async () => mockSttOptions().onTranscript("stray"));
    expect(latestDraft).toEqual(EMPTY_ADHKAR_DRAFT);
  });

  describe("while a field is dictating", () => {
    beforeEach(() => {
      mockStt.listening = true;
      mockStt.activeField = "arabic";
    });

    it("labels its microphone as stop and says it is listening", async () => {
      await renderWithTheme(<Form />);
      const stop = screen.getByRole("button", { name: t("customAdhkar.stt.stopDictate") });
      expect(stop.props.accessibilityHint).toBe(t("customAdhkar.stt.listening"));
      expect(screen.getAllByRole("button", { name: dictate() })).toHaveLength(2);
    });

    it("stops dictation when its microphone is pressed again", async () => {
      await renderWithTheme(<Form />);
      await fireEvent.press(
        screen.getByRole("button", { name: t("customAdhkar.stt.stopDictate") }),
      );
      expect(mockStt.stop).toHaveBeenCalledTimes(1);
      expect(mockStt.start).not.toHaveBeenCalled();
    });

    it("aborts dictation when the user types in that field", async () => {
      await renderWithTheme(<Form />);
      await fireEvent.changeText(screen.getByLabelText(label("arabic")), "typed");
      expect(mockStt.abort).toHaveBeenCalledTimes(1);
      expect(latestDraft.arabic).toBe("typed");
    });

    it("keeps dictating when the user types in another field", async () => {
      await renderWithTheme(<Form />);
      await fireEvent.changeText(screen.getByLabelText(label("translation")), "typed");
      expect(mockStt.abort).not.toHaveBeenCalled();
    });

    it("routes the transcript to the active field", async () => {
      await renderWithTheme(<Form />);
      await act(async () => mockSttOptions().onTranscript("الحمد لله"));
      expect(latestDraft.arabic).toBe("الحمد لله");
    });
  });

  it("disables dictation while saving", async () => {
    await renderWithTheme(<Form saving />);
    for (const mic of screen.getAllByRole("button", { name: dictate() })) {
      expect(mic).toBeDisabled();
    }
  });

  it.each([
    ["permission", "warning", "customAdhkar.stt.permissionDenied"],
    ["noSpeech", "info", "customAdhkar.stt.couldNotHear"],
    ["unavailable", "warning", "customAdhkar.stt.unavailable"],
    ["generic", "error", "customAdhkar.stt.errorGeneric"],
  ] as const)("reports a %s dictation error as a %s toast", async (kind, level, key) => {
    await renderWithTheme(<Form />);
    await act(async () => mockSttOptions().onError?.(kind));
    expect(mockToast[level]).toHaveBeenCalledWith(t(key));
  });
});
