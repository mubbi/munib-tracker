import { setTtsVoice, updateQuranPrefs } from "./quran-shortcuts";
import { setSetting } from "./shortcuts";
import { setTtsVoice as setTtsVoiceDirect } from "./tts-voice";

jest.mock("./shortcuts", () => ({ setSetting: jest.fn(async () => undefined) }));
jest.mock("./tts-voice", () => ({ setTtsVoice: jest.fn(async () => undefined) }));

const setSettingMock = setSetting as jest.Mock;

beforeEach(() => setSettingMock.mockClear());

describe("updateQuranPrefs routes each Qur'an pref through its registered setting", () => {
  it.each([
    [{ readerLayout: "page" }, "quran.reader.layout", "page"],
    [{ readerLayout: undefined }, "quran.reader.layout", "ayah"],
    [{ arabicScript: "indopak" }, "quran.reader.script", "indopak"],
    [{ arabicScript: undefined }, "quran.reader.script", "uthmani"],
    [{ mushafLayout: "indopak-15" }, "quran.reader.mushafLayout", "indopak-15"],
    [{ mushafLayout: undefined }, "quran.reader.mushafLayout", "madani-15"],
    [{ preferredTranslationIds: ["en.sahih", "ur.x"] }, "quran.reader.translation", "en.sahih"],
    [{ secondaryTranslationId: "ur.x" }, "quran.reader.secondTranslation", "ur.x"],
    [{ secondaryTranslationId: undefined }, "quran.reader.secondTranslation", ""],
    [{ preferredTafsirId: "ibn-kathir" }, "quran.reader.tafsir", "ibn-kathir"],
    [{ preferredTafsirId: undefined }, "quran.reader.tafsir", ""],
    [{ showWordByWord: true }, "quran.reader.wordByWord", true],
    [{ showWordByWord: undefined }, "quran.reader.wordByWord", false],
    [{ showTajweed: true }, "quran.reader.tajweed", true],
    [{ showTajweed: false }, "quran.reader.tajweed", false],
    [{ preferredReciterDir: "Alafasy" }, "quran.recitation.reciter", "Alafasy"],
    [{ translationAudio: "after" }, "quran.recitation.translationAudio", "after"],
    [{ translationAudio: undefined }, "quran.recitation.translationAudio", "off"],
    [{ repeatMode: "verse" }, "quran.recitation.repeat", "verse"],
    [{ repeatMode: undefined }, "quran.recitation.repeat", "off"],
    [{ repeatRange: { start: 1, end: 3 } }, "quran.recitation.repeatRange", { start: 1, end: 3 }],
  ] as const)("%j → %s", async (patch, id, value) => {
    await updateQuranPrefs(patch as never);
    expect(setSettingMock).toHaveBeenCalledWith(id, value);
  });

  it("writes several keys in order", async () => {
    await updateQuranPrefs({ showTajweed: true, repeatMode: "surah" });
    expect(setSettingMock.mock.calls).toEqual([
      ["quran.reader.tajweed", true],
      ["quran.recitation.repeat", "surah"],
    ]);
  });

  it("rejects device voices (they go through setTtsVoice)", async () => {
    await expect(updateQuranPrefs({ ttsVoiceByLang: { en: "v" } })).rejects.toThrow(
      "Use setTtsVoice(lang, voiceId) for device voices",
    );
    expect(setSettingMock).not.toHaveBeenCalled();
  });

  it("rejects a pref with no registered setting", async () => {
    await expect(updateQuranPrefs({ notAPref: 1 } as never)).rejects.toThrow(
      `Qur'an pref "notAPref" has no registered setting`,
    );
  });

  it("re-exports setTtsVoice", () => {
    expect(setTtsVoice).toBe(setTtsVoiceDirect);
  });
});
