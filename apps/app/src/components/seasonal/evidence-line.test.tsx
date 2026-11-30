import { fireEvent, screen } from "@testing-library/react-native";

import { EvidenceLine, type EvidenceRef } from "@/components/seasonal/evidence-line";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

beforeEach(() => resetExpoRouterMock());

const renderLine = (refs: readonly EvidenceRef[]) => renderWithTheme(<EvidenceLine refs={refs} />);

describe("EvidenceLine", () => {
  it("renders nothing when every ref is a book", async () => {
    await renderLine([{ kind: "book", work: "hidaya" } as EvidenceRef]);
    expect(screen.queryByText("Evidence:")).toBeNull();
  });

  it("renders nothing for an empty list", async () => {
    await renderLine([]);
    expect(screen.queryByText("Evidence:")).toBeNull();
  });

  it("links a single-ayah Qur'an ref to the reader at that ayah", async () => {
    await renderLine([{ kind: "quran", surah: 24, ayahFrom: 61 }]);

    expect(screen.getByText("Evidence:")).toBeTruthy();
    await fireEvent.press(screen.getByRole("link", { name: "Qur'an 24:61" }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/quran/[surah]",
      params: { surah: "24", ayah: "61" },
    });
  });

  it("shows an ayah range and separates later refs with a dot", async () => {
    await renderLine([
      { kind: "hadith", collection: "bukhari", number: 887, grade: "sahih" },
      { kind: "quran", surah: 2, ayahFrom: 183, ayahTo: 185 },
    ]);

    expect(screen.getByText("Bukhari 887")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Qur'an 2:183–185" })).toBeTruthy();
    expect(screen.getByText("·")).toBeTruthy();
  });

  it("labels hadith gradings and prints Muslim's Abd al-Baqi number", async () => {
    await renderLine([
      {
        kind: "hadith",
        collection: "muslim",
        number: 4880,
        arabicNumber: "1977.03",
        grade: "sahih",
      },
      { kind: "hadith", collection: "muslim", number: 728, grade: "sahih" },
      { kind: "hadith", collection: "tirmidhi", number: 3585, grade: "disputed" },
      { kind: "hadith", collection: "abudawud", number: 1257, grade: "hasan" },
    ]);

    expect(screen.getByText("Muslim 1977")).toBeTruthy();
    expect(screen.getByText("· Muslim 728")).toBeTruthy();
    expect(screen.getByText("· Tirmidhi 3585 (gradings differ)")).toBeTruthy();
    expect(screen.getByText("· Abu Dawud 1257 (hasan)")).toBeTruthy();
  });

  it("renders outside-corpus citations and whole datasets as plain text", async () => {
    await renderLine([
      { kind: "citation", collection: "ahmad", number: 16912, grade: "disputed" },
      { kind: "dataset", dataset: "duroods" },
      { kind: "dataset", dataset: "adhkar" },
    ]);

    expect(screen.getByText("Ahmad 16912 (gradings differ)")).toBeTruthy();
    expect(screen.getByText("· Salawat collection")).toBeTruthy();
    expect(screen.getByText("· Daily adhkar collection")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders an unknown ref kind (e.g. from newer content data) as an empty entry", async () => {
    await renderLine([
      { kind: "dataset", dataset: "adhkar" },
      { kind: "video", id: "x" } as unknown as EvidenceRef,
    ]);

    expect(screen.getByText("Daily adhkar collection")).toBeTruthy();
    expect(screen.getByText("·")).toBeTruthy();
  });
});
