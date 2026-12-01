import type { SunnahHabitsState } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import i18n from "@/i18n";
import en from "@/i18n/en.json";
import { type HabitContext, habitCheckKey } from "@/lib/sunnah-habits";
import { buildHabitContext, buildSunnahHabitsState } from "@/test-support/fixtures/seasonal";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

import { HabitDetailSheet } from "./habit-detail-sheet";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/quran/recite-along-button", () => ({
  ReciteAlongButton: jest.fn(() => null),
}));
jest.mock("@/components/fiqh/madhhab-note", () => ({
  MadhhabNote: ({ id }: { id: string }) => {
    const { Text: MockText } = require("react-native");
    return <MockText>{`madhhab-note:${id}`}</MockText>;
  },
}));

const mockActions = {
  add: jest.fn(async (_id: string) => undefined),
  setTarget: jest.fn(async (_id: string, _target: number) => undefined),
};
jest.mock("@/stores/sunnah-habits-store", () => ({
  useSunnahHabitsActions: () => mockActions,
}));

const DATE = "2026-11-30";
const H = en.sunnahHabits;
const title = (id: string) => i18n.t(`sunnahHabits.items.${id}.title`);
const hint = (id: string) => i18n.t(`sunnahHabits.items.${id}.hint`);
const WALK = { id: "custom:walk", title: "Evening walk" };

async function setup({
  habitId,
  state: stateOverrides = {},
  ctx = buildHabitContext(),
  excusedReason,
}: {
  habitId: string | null;
  state?: Partial<SunnahHabitsState>;
  ctx?: HabitContext;
  excusedReason?: ComponentProps<typeof HabitDetailSheet>["excusedReason"];
}) {
  const onClose = jest.fn();
  const onRemove = jest.fn();
  await renderWithTheme(
    <HabitDetailSheet
      habitId={habitId}
      state={buildSunnahHabitsState({ custom: [WALK], ...stateOverrides })}
      date={DATE}
      ctx={ctx}
      excusedReason={excusedReason}
      onClose={onClose}
      onRemove={onRemove}
    />,
  );
  return { onClose, onRemove };
}

const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
});

describe("HabitDetailSheet", () => {
  it("stays closed without a habit", async () => {
    await setup({ habitId: null, excusedReason: "hayd" });
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("stays closed for an id that no longer resolves", async () => {
    await setup({ habitId: "custom:gone" });
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("shows a selected habit's hint, evidence, history and today's state", async () => {
    await setup({ habitId: "miswak", state: { selected: ["miswak"] } });
    expect(screen.getByText(hint("miswak"))).toBeTruthy();
    expect(screen.getByText(H.notYetA11y)).toBeTruthy();
    expect(screen.getByText(H.detail.history)).toBeTruthy();
    expect(screen.getByText(en.seasonalEvidence.label)).toBeTruthy();
    // Miswak has no target to tune and no source to open.
    expect(screen.queryByText(H.detail.target)).toBeNull();
    expect(screen.queryByRole("button", { name: H.detail.open })).toBeNull();
  });

  it("joins today's done state with the progress line", async () => {
    await setup({
      habitId: "istighfar_100",
      state: { selected: ["istighfar_100"] },
      ctx: buildHabitContext({
        zikrCountsFor: (date) => (date === DATE ? { "anytime-istighfar": 100 } : undefined),
      }),
    });
    expect(screen.getByText(`${H.doneA11y} · ${H.from.tasbeeh} · 100/100`)).toBeTruthy();
  });

  it("removes a selected habit through the caller, closing first", async () => {
    const { onClose, onRemove } = await setup({
      habitId: "miswak",
      state: { selected: ["miswak"] },
    });
    await fireEvent.press(button(H.detail.remove));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("miswak", title("miswak"));
  });

  it("previews a catalog habit that isn't on the list, with Add", async () => {
    const { onClose } = await setup({ habitId: "smile" });
    expect(screen.getByText(hint("smile"))).toBeTruthy();
    expect(screen.queryByText(H.notYetA11y)).toBeNull();
    expect(screen.queryByText(H.detail.history)).toBeNull();
    expect(screen.queryByRole("button", { name: H.detail.remove })).toBeNull();

    await act(async () => {
      await fireEvent.press(button(H.addToMine));
    });
    expect(mockActions.add).toHaveBeenCalledWith("smile");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disables Add once the list is full", async () => {
    const selected = Array.from({ length: 12 }, (_, i) => `custom:${i}`);
    await setup({ habitId: "smile", state: { selected } });
    expect(button(H.addToMine)).toBeDisabled();
  });

  it("shows a custom habit without hint or evidence", async () => {
    await setup({ habitId: WALK.id, state: { selected: [WALK.id] } });
    expect(screen.getByText(H.notYetA11y)).toBeTruthy();
    expect(screen.queryByText(en.seasonalEvidence.label)).toBeNull();
    expect(screen.queryByRole("button", { name: H.detail.open })).toBeNull();
  });

  it("tunes a user-set target, never below one", async () => {
    await setup({ habitId: "salawat", state: { selected: ["salawat"], targets: { salawat: 2 } } });
    expect(screen.getByText(H.detail.target)).toBeTruthy();
    const label = `Daily target for ${title("salawat")}`;
    await fireEvent.press(button(`Increase ${label}`));
    expect(mockActions.setTarget).toHaveBeenLastCalledWith("salawat", 3);
    await fireEvent.press(button(`Decrease ${label}`));
    expect(mockActions.setTarget).toHaveBeenLastCalledWith("salawat", 1);
  });

  it("opens the habit's source after closing", async () => {
    const { onClose } = await setup({ habitId: "salawat", state: { selected: ["salawat"] } });
    await fireEvent.press(button(H.detail.open));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/tasbeeh/[zikrId]",
      params: { zikrId: "after_azan-salawat" },
    });
  });

  it("offers recite-along for a selected Qur'an habit, with the hayd note", async () => {
    await setup({
      habitId: "ayat_kursi_sleep",
      state: { selected: ["ayat_kursi_sleep"] },
      excusedReason: "hayd",
    });
    expect(lastProps(ReciteAlongButton).habitId).toBe("ayat_kursi_sleep");
    expect(screen.getByText("madhhab-note:hayd.quranRecitation")).toBeTruthy();
  });

  it("offers no recite-along while previewing a Qur'an habit", async () => {
    await setup({ habitId: "ayat_kursi_sleep", excusedReason: "travel" });
    expect(ReciteAlongButton).not.toHaveBeenCalled();
    expect(screen.queryByText(/^madhhab-note:/)).toBeNull();
  });

  it("drops recite-along once the Qur'an habit is done today", async () => {
    await setup({
      habitId: "ayat_kursi_sleep",
      state: {
        selected: ["ayat_kursi_sleep"],
        checks: { [habitCheckKey("ayat_kursi_sleep", DATE)]: 1 },
      },
    });
    expect(ReciteAlongButton).not.toHaveBeenCalled();
    expect(screen.getByText(H.doneA11y)).toBeTruthy();
  });

  it("shows no hayd note for a habit without recitation", async () => {
    await setup({ habitId: "miswak", state: { selected: ["miswak"] }, excusedReason: "hayd" });
    expect(screen.queryByText(/^madhhab-note:/)).toBeNull();
  });
});
