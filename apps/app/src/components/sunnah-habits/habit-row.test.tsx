import type { SunnahHabitsState } from "@munib-tracker/shared/types";
import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { ReciteAlongButton } from "@/components/quran/recite-along-button";
import { TvLayout } from "@/constants/tv-layout";
import i18n from "@/i18n";
import en from "@/i18n/en.json";
import {
  type HabitContext,
  habitCheckKey,
  type ResolvedHabit,
  resolveHabit,
} from "@/lib/sunnah-habits";
import { ancestorProps } from "@/test-support/fiber";
import { buildHabitContext, buildSunnahHabitsState } from "@/test-support/fixtures/seasonal";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { HabitRow, habitControl } from "./habit-row";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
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
  toggle: jest.fn(async (_id: string, _date: string) => undefined),
  setValue: jest.fn(async (_id: string, _date: string, _value: number) => undefined),
};
jest.mock("@/stores/sunnah-habits-store", () => ({
  useSunnahHabitsActions: () => mockActions,
}));

const DATE = "2026-11-30";
const H = en.sunnahHabits;
const title = (id: string) => i18n.t(`sunnahHabits.items.${id}.title`);
const hint = (id: string) => i18n.t(`sunnahHabits.items.${id}.hint`);
const WALK = { id: "custom:walk", title: "Evening walk" };
const PAGES = { id: "custom:pages", title: "Read pages", target: 3 };

function habitOf(state: SunnahHabitsState, id: string): ResolvedHabit {
  const habit = resolveHabit(state, id);
  if (!habit) throw new Error(`unknown habit ${id}`);
  return habit;
}

/** Zikr counts served for {@link DATE}. */
const zikrCtx = (counts: Record<string, number>) =>
  buildHabitContext({ zikrCountsFor: (date) => (date === DATE ? counts : undefined) });

async function setup({
  id,
  state: stateOverrides = {},
  ctx = buildHabitContext(),
  habit,
  ...props
}: {
  id: string;
  state?: Partial<SunnahHabitsState>;
  ctx?: HabitContext;
  habit?: ResolvedHabit;
} & Partial<Pick<ComponentProps<typeof HabitRow>, "excusedReason" | "onOpenDetail">>) {
  const state = buildSunnahHabitsState({
    selected: [id],
    custom: [WALK, PAGES],
    ...stateOverrides,
  });
  await renderWithTheme(
    <HabitRow state={state} habit={habit ?? habitOf(state, id)} date={DATE} ctx={ctx} {...props} />,
  );
}

const increase = (label: string) => screen.getByRole("button", { name: `Increase ${label}` });
const decrease = (label: string) => screen.getByRole("button", { name: `Decrease ${label}` });
const openButton = (id: string) => screen.getByRole("button", { name: `Open ${title(id)}` });

beforeEach(() => {
  jest.clearAllMocks();
  resetExpoRouterMock();
});

describe("habitControl", () => {
  const state = buildSunnahHabitsState({ custom: [WALK, PAGES] });

  it.each([
    ["miswak", "tick"],
    ["salawat", "tick"],
    ["istighfar_100", "derived"],
    [WALK.id, "tick"],
    [PAGES.id, "step"],
  ])("keeps %s with a %s control", (id, control) => {
    expect(habitControl(habitOf(state, id))).toBe(control);
  });
});

describe("HabitRow on the habits screen (with a detail sheet)", () => {
  const onPlatform = usePlatformSwitch();

  it("opens the detail from the body and ticks from the circle", async () => {
    const onOpenDetail = jest.fn();
    await setup({ id: "miswak", onOpenDetail });

    await fireEvent.press(screen.getByRole("button", { name: `${title("miswak")}, details` }));
    expect(onOpenDetail).toHaveBeenCalledTimes(1);

    const tick = screen.getByRole("checkbox", { name: title("miswak") });
    expect(tick).not.toBeChecked();
    await fireEvent.press(tick);
    expect(mockActions.toggle).toHaveBeenCalledWith("miswak", DATE);
  });

  it("shows a ticked habit as checked", async () => {
    await setup({
      id: "miswak",
      state: { checks: { [habitCheckKey("miswak", DATE)]: 1 } },
      onOpenDetail: jest.fn(),
    });
    expect(screen.getByRole("checkbox", { name: title("miswak") })).toBeChecked();
  });

  it("steps a custom count habit, never below zero", async () => {
    await setup({
      id: PAGES.id,
      state: { checks: { [habitCheckKey(PAGES.id, DATE)]: 2 } },
      onOpenDetail: jest.fn(),
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("2/3")).toBeTruthy();

    await fireEvent.press(increase(PAGES.title));
    expect(mockActions.setValue).toHaveBeenLastCalledWith(PAGES.id, DATE, 3);
    await fireEvent.press(decrease(PAGES.title));
    expect(mockActions.setValue).toHaveBeenLastCalledWith(PAGES.id, DATE, 1);
  });

  it("keeps a stepped count at zero when decreasing from zero", async () => {
    await setup({ id: PAGES.id, onOpenDetail: jest.fn() });
    // The stepper itself disables Decrease at its minimum; call it directly as a press would.
    ancestorProps<{ onDecrement: () => void }>(
      decrease(PAGES.title),
      (props) => typeof props.onDecrement === "function",
    ).onDecrement();
    expect(mockActions.setValue).toHaveBeenLastCalledWith(PAGES.id, DATE, 0);
  });

  it("offers the source while a derived habit isn't done", async () => {
    await setup({
      id: "istighfar_100",
      ctx: zikrCtx({ "anytime-istighfar": 40 }),
      onOpenDetail: jest.fn(),
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(`${H.from.tasbeeh} · 40/100`)).toBeTruthy();

    await fireEvent.press(openButton("istighfar_100"));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/tasbeeh/[zikrId]",
      params: { zikrId: "anytime-istighfar" },
    });
    expect(
      ancestorProps(openButton("istighfar_100"), (props) => "hitTarget" in props).hitTarget,
    ).toBeUndefined();
  });

  it("shows a done mark (not a tick) when the source completed the habit", async () => {
    await setup({
      id: "istighfar_100",
      ctx: zikrCtx({ "anytime-istighfar": 120 }),
      onOpenDetail: jest.fn(),
    });
    expect(screen.getByLabelText(H.doneA11y)).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Open ${title("istighfar_100")}` })).toBeNull();
    expect(screen.getByText(`${H.from.tasbeeh} · 100/100`)).toBeTruthy();
  });

  it("doesn't let the user untick salawat the tasbeeh completed", async () => {
    await setup({
      id: "salawat",
      ctx: zikrCtx({ "after_azan-salawat": 10 }),
      onOpenDetail: jest.fn(),
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByLabelText(H.doneA11y)).toBeTruthy();
  });

  it("lets the user untick salawat they ticked by hand", async () => {
    await setup({
      id: "salawat",
      state: { checks: { [habitCheckKey("salawat", DATE)]: 10 } },
      ctx: zikrCtx({ "after_azan-salawat": 10 }),
      onOpenDetail: jest.fn(),
    });
    expect(screen.getByRole("checkbox", { name: title("salawat") })).toBeChecked();
  });

  it("falls back to a not-yet mark for a derived habit without a source link", async () => {
    const state = buildSunnahHabitsState({ selected: ["istighfar_100"] });
    const base = habitOf(state, "istighfar_100");
    const def = base.def;
    if (!def) throw new Error("catalog habit expected");
    const { link: _link, ...unlinked } = def;
    await setup({
      id: "istighfar_100",
      habit: { ...base, def: unlinked },
      onOpenDetail: jest.fn(),
    });
    expect(screen.getByLabelText(H.notYetA11y)).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Open ${title("istighfar_100")}` })).toBeNull();
  });

  it("gives the open button a TV-sized target", async () => {
    onPlatform({ OS: "android", isTV: true });
    await setup({ id: "istighfar_100", onOpenDetail: jest.fn() });
    expect(
      ancestorProps(openButton("istighfar_100"), (props) => "hitTarget" in props).hitTarget,
    ).toBe(TvLayout.minFocusTargetDp);
  });
});

describe("HabitRow on the home card / Tracker (no detail sheet)", () => {
  it("ticks a yes/no habit from the whole row, with its hint", async () => {
    await setup({ id: "miswak" });
    const row = screen.getByRole("checkbox", { name: title("miswak") });
    expect(row.props.accessibilityHint).toBe(hint("miswak"));
    await fireEvent.press(row);
    expect(mockActions.toggle).toHaveBeenCalledWith("miswak", DATE);
  });

  it("gives a custom yes/no habit no subtitle", async () => {
    await setup({ id: WALK.id });
    const row = screen.getByRole("checkbox", { name: WALK.title });
    expect(row.props.accessibilityHint).toBeUndefined();
  });

  it("steps a custom count habit beside its progress", async () => {
    await setup({ id: PAGES.id, state: { checks: { [habitCheckKey(PAGES.id, DATE)]: 1 } } });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(PAGES.title)).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
    await fireEvent.press(increase(PAGES.title));
    expect(mockActions.setValue).toHaveBeenCalledWith(PAGES.id, DATE, 2);
  });

  it("shows a derived habit's state, hint and source link", async () => {
    await setup({ id: "istighfar_100", ctx: zikrCtx({ "anytime-istighfar": 7 }) });
    expect(screen.getByText(`${hint("istighfar_100")} · ${H.from.tasbeeh} · 7/100`)).toBeTruthy();
    expect(screen.getByLabelText(H.notYetA11y)).toBeTruthy();
    expect(openButton("istighfar_100")).toBeTruthy();
  });

  it("offers recite-along for a Qur'an habit until it is done, with the hayd note", async () => {
    await setup({ id: "ayat_kursi_sleep", excusedReason: "hayd" });
    expect(lastProps(ReciteAlongButton).habitId).toBe("ayat_kursi_sleep");
    expect(screen.getByText("madhhab-note:hayd.quranRecitation")).toBeTruthy();
  });

  it("drops recite-along once the Qur'an habit is done, and the note outside hayd", async () => {
    await setup({
      id: "ayat_kursi_sleep",
      state: { checks: { [habitCheckKey("ayat_kursi_sleep", DATE)]: 1 } },
      excusedReason: "travel",
    });
    expect(ReciteAlongButton).not.toHaveBeenCalled();
    expect(screen.queryByText(/^madhhab-note:/)).toBeNull();
  });

  it("shows no hayd note for a habit without recitation", async () => {
    await setup({ id: "miswak", excusedReason: "hayd" });
    expect(screen.queryByText(/^madhhab-note:/)).toBeNull();
  });
});
