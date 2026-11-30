import { screen } from "@testing-library/react-native";

import {
  ZikrReciteAlongButtons,
  ZikrReciteAlongCard,
} from "@/components/tasbeeh/zikr-recite-along";
import type { Passage } from "@/lib/quran-companion/types";
import { renderWithTheme } from "@/test-support/render";

type ButtonProps = { passage: Passage; variant?: string; size?: string; label?: string };
type CardProps = { passages: readonly Passage[]; title?: string; body?: string };

jest.mock("@/components/quran/recite-along-button", () => {
  const { Text } = require("react-native");
  return {
    ReciteAlongButton: ({ passage, variant, size, label }: ButtonProps) => (
      <Text>{`button ${passage.surah}:${passage.ayahStart}-${passage.ayahEnd} ${variant} ${size} ${label ?? "(default label)"}`}</Text>
    ),
  };
});

jest.mock("@/components/quran/recite-along-card", () => {
  const { Text } = require("react-native");
  return {
    ReciteAlongCard: ({ passages, title, body }: CardProps) => (
      <Text>{`card ${passages.map((p) => `${p.surah}:${p.ayahStart}-${p.ayahEnd}`).join(",")} | ${title} | ${body}`}</Text>
    ),
  };
});

describe("ZikrReciteAlongCard", () => {
  it("offers reciting along for a Qur'anic remembrance", async () => {
    await renderWithTheme(<ZikrReciteAlongCard zikrId="after_prayer-ayat-al-kursi" />);
    expect(screen.getByText(/^card 2:255-255 \| Recite it along \| These are ayahs/)).toBeTruthy();
  });

  it("renders nothing for an ordinary zikr", async () => {
    await renderWithTheme(<ZikrReciteAlongCard zikrId="after_prayer-tasbih" />);
    expect(screen.queryByText(/^card/)).toBeNull();
  });
});

describe("ZikrReciteAlongButtons", () => {
  it("shows one unlabelled button for a single passage", async () => {
    await renderWithTheme(<ZikrReciteAlongButtons zikrId="after_prayer-ayat-al-kursi" />);
    expect(screen.getAllByText(/^button/)).toHaveLength(1);
    expect(screen.getByText("button 2:255-255 ghost sm (default label)")).toBeTruthy();
  });

  it("labels each button by reference when there are several (the three Quls)", async () => {
    await renderWithTheme(<ZikrReciteAlongButtons zikrId="before_sleep-ikhlas" />);
    const buttons = screen.getAllByText(/^button/);
    expect(buttons).toHaveLength(3);
    expect(screen.getByText(/^button 112:1-4 ghost sm Al-Ikhlas 1–4$/i)).toBeTruthy();
    expect(screen.getByText(/^button 113:1-5 ghost sm /)).toBeTruthy();
    expect(screen.getByText(/^button 114:1-6 ghost sm /)).toBeTruthy();
    expect(screen.queryByText(/\(default label\)/)).toBeNull();
  });

  it("renders nothing for an ordinary zikr", async () => {
    await renderWithTheme(<ZikrReciteAlongButtons zikrId="after_prayer-tasbih" />);
    expect(screen.queryByText(/^button/)).toBeNull();
  });
});
