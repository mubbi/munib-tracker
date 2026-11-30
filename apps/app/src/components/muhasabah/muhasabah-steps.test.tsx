import type { MuhasabahConfig } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import type { MuhasabahStep } from "@/lib/muhasabah/flow";
import { DEFAULT_MUHASABAH_CONFIG, emptyMuhasabahDraft } from "@/lib/muhasabah/model";
import { buildZikrItem } from "@/test-support/fixtures/zikr";
import { renderWithTheme } from "@/test-support/render";

import { MuhasabahStepBody } from "./muhasabah-steps";

jest.mock("@/components/content/reading-card", () => ({
  ReadingCard: ({ item }: { item: { id: string } }) => {
    const { Text } = require("react-native");
    return <Text>{`reading ${item.id}`}</Text>;
  },
}));

type Props = ComponentProps<typeof MuhasabahStepBody>;

const RECAP: Props["recap"] = {
  fardOnTime: 5,
  fardLate: 0,
  fardTotal: 5,
  voluntary: 2,
  excusedReason: null,
};

async function setup(step: MuhasabahStep, overrides: Partial<Props> = {}) {
  const props: Props = {
    step,
    draft: emptyMuhasabahDraft(),
    onDraftChange: jest.fn(),
    onAnswer: jest.fn(),
    config: DEFAULT_MUHASABAH_CONFIG,
    recap: RECAP,
    istighfar: undefined,
    thanked: false,
    onThank: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<MuhasabahStepBody {...props} />);
  return props;
}

const withSaveText = (saveRepentText: boolean): MuhasabahConfig => ({
  ...DEFAULT_MUHASABAH_CONFIG,
  prefs: { ...DEFAULT_MUHASABAH_CONFIG.prefs, saveRepentText },
});

describe("MuhasabahStepBody — Salah recap", () => {
  it("shows a full day without the late or gentle lines", async () => {
    await setup("salah");
    expect(screen.getByText("5 of 5 fard on time")).toBeTruthy();
    expect(screen.getByText("2 Sunnah or Nafl")).toBeTruthy();
    expect(screen.queryByText(/prayed later/)).toBeNull();
    expect(screen.queryByText(/Missed one\?/)).toBeNull();
  });

  it("adds the late count and a gentle line when some fard is unlogged", async () => {
    await setup("salah", { recap: { ...RECAP, fardOnTime: 2, fardLate: 1 } });
    expect(screen.getByText("1 prayed later in its time or made up")).toBeTruthy();
    expect(screen.getByText(/Missed one\? Make it up when you can/)).toBeTruthy();
  });

  it("shows rest copy on an excused day", async () => {
    await setup("salah", { recap: { ...RECAP, excusedReason: "hayd" } });
    expect(screen.getByText(/Your Salah tracking is paused/)).toBeTruthy();
    expect(screen.queryByText(/fard on time/)).toBeNull();
  });
});

describe("MuhasabahStepBody — other screens", () => {
  it("asks each configured prompt and reports the chosen answer", async () => {
    const props = await setup("prompts");
    expect(screen.getByText("Did I guard my gaze?")).toBeTruthy();
    await fireEvent.press(
      screen.getByLabelText("Did I guard my tongue (backbiting, lying, harsh words)?: Partly"),
    );
    expect(props.onAnswer).toHaveBeenCalledWith("tongue", "partly");
  });

  it("records gratitude and the Alhamdulillah tap", async () => {
    const props = await setup("gratitude");
    await fireEvent.changeText(screen.getByLabelText("Today I'm grateful for"), "Family");
    expect(props.onDraftChange).toHaveBeenCalledWith({ gratitude: "Family" });
    await fireEvent.press(screen.getByText("Alhamdulillah"));
    expect(props.onThank).toHaveBeenCalledTimes(1);
  });

  it("marks Alhamdulillah as done once thanked", async () => {
    await setup("gratitude", { thanked: true });
    expect(screen.getByText("Alhamdulillah ✓")).toBeTruthy();
  });

  it("toggles repentance and the istighfar reading, without a note field when not repenting", async () => {
    const props = await setup("repent");
    expect(screen.queryByLabelText("Private note")).toBeNull();
    expect(screen.queryByText(/^reading /)).toBeNull();
    await fireEvent.press(
      screen.getByRole("switch", { name: "There is something I want to repent from" }),
    );
    expect(props.onDraftChange).toHaveBeenCalledWith({ repented: true });
    await fireEvent.press(screen.getByRole("switch", { name: "I read Sayyid al-Istighfar" }));
    expect(props.onDraftChange).toHaveBeenCalledWith({ readIstighfar: true });
  });

  it("offers a private note when repenting and text is kept", async () => {
    const props = await setup("repent", {
      draft: { ...emptyMuhasabahDraft(), repented: true },
      config: withSaveText(true),
      istighfar: buildZikrItem({ id: "morning-sayyid-al-istighfar" }),
    });
    expect(screen.getByText("reading morning-sayyid-al-istighfar")).toBeTruthy();
    expect(screen.queryByText(/Only the fact that you turned to Allah/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Private note"), "Harsh words");
    expect(props.onDraftChange).toHaveBeenCalledWith({ repentNote: "Harsh words" });
  });

  it("saves only the fact of repenting when text isn't kept", async () => {
    await setup("repent", {
      draft: { ...emptyMuhasabahDraft(), repented: true },
      config: withSaveText(false),
    });
    expect(screen.queryByLabelText("Private note")).toBeNull();
    expect(
      screen.getByText("Only the fact that you turned to Allah is saved, never any text."),
    ).toBeTruthy();
  });

  it("records tomorrow's intention", async () => {
    const props = await setup("intention");
    await fireEvent.changeText(screen.getByLabelText("Tomorrow I intend to"), "Call my mother");
    expect(props.onDraftChange).toHaveBeenCalledWith({ intention: "Call my mother" });
  });
});
