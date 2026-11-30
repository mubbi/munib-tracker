import { SALAH_GUIDE_PHRASES } from "@munib-tracker/shared/content/salah-guide-phrases";
import type { WasiyyahData } from "@munib-tracker/shared/types";
import { act, renderHook } from "@testing-library/react-native";

import i18n from "@/i18n";
import { exportPrintableDocument } from "@/lib/printable/export-document";

import { useWasiyyahExport, wasiyyahShahadah } from "./use-wasiyyah-export";
import { emptyWasiyyahData } from "./wasiyyah";

jest.mock("@/lib/printable/export-document", () => ({
  exportPrintableDocument: jest.fn(async () => "shared"),
}));

jest.mock("@/hooks/use-record-format", () => ({
  useRecordFormat: () => mockFormat,
}));

const mockFormat = {
  lang: "fr",
  dir: "ltr" as const,
  money: (amount: number, currency: string) => `${currency} ${amount}`,
  formatDate: (day: string) => day,
};

jest.mock("@munib-tracker/shared/content/salah-guide-phrases", () => {
  const actual = jest.requireActual("@munib-tracker/shared/content/salah-guide-phrases");
  // A mutable copy, so a test can swap the dataset rows in place.
  return { ...actual, SALAH_GUIDE_PHRASES: [...actual.SALAH_GUIDE_PHRASES] };
});

type Phrase = { id: string; arabic?: string; reference?: string };
const phrases = SALAH_GUIDE_PHRASES as unknown as Phrase[];
const datasetPhrases = [...phrases];
const setPhrases = (rows: Phrase[]) => phrases.splice(0, phrases.length, ...rows);

const exportDoc = exportPrintableDocument as jest.Mock;

function data(overrides: Partial<WasiyyahData> = {}): WasiyyahData {
  return {
    ...emptyWasiyyahData("2026-11-23", "USD"),
    testator: { name: "Aminah", date: "2026-11-23" },
    witnesses: ["Ali", "Umar"],
    ...overrides,
  };
}

async function exportHtml(d: WasiyyahData): Promise<string> {
  const { result } = await renderHook(() => useWasiyyahExport());
  await act(async () => {
    await result.current(d);
  });
  return String(exportDoc.mock.calls[0]?.[0]);
}

beforeEach(() => {
  exportDoc.mockClear();
  setPhrases(datasetPhrases);
});

describe("useWasiyyahExport in a non-English locale", () => {
  it("prints English side by side and labels heir bequests", async () => {
    const enTitle = i18n.getFixedT("en")("wasiyyah.doc.title");
    const sonLabel = i18n.t("heirs.son");
    const html = await exportHtml(
      data({
        sideBySideEnglish: true,
        bequests: [
          {
            id: "h",
            beneficiary: "Zayd",
            kind: "person",
            amount: 10,
            isHeir: true,
            heirType: "son",
            heirAcknowledged: true,
          },
        ],
      }),
    );
    expect(html).toContain(enTitle);
    expect(html).toContain(`Zayd (${sonLabel})`);
    expect(html).toContain('lang="fr"');
  });
});

describe("wasiyyahShahadah", () => {
  it("reads the shahadah from the dataset", () => {
    expect(wasiyyahShahadah().reference).toBe("Sahih Muslim 234");
  });

  it("falls back to blank strings when the dataset phrase is missing", () => {
    setPhrases([]);
    expect(wasiyyahShahadah()).toEqual({
      arabic: "",
      transliteration: "",
      translation: "",
      reference: "",
    });
  });

  it("blanks only the fields the dataset phrase lacks", () => {
    setPhrases([{ id: "wudu-dua", arabic: "ARABIC", reference: "REF" }]);
    expect(wasiyyahShahadah()).toEqual({
      arabic: "ARABIC",
      transliteration: "",
      translation: "",
      reference: "REF",
    });
  });
});
