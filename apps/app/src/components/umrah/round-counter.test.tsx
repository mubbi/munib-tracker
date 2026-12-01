import { act, fireEvent, screen } from "@testing-library/react-native";

import {
  formatLapDuration,
  isAccidentalRepeat,
  ROUND_REPEAT_GUARD_MS,
  RoundCounter,
} from "@/components/umrah/round-counter";
import i18n from "@/i18n";
import { triggerHaptic } from "@/lib/haptics";
import {
  MOCK_INTERACTIVE_TARGET,
  pressWebKey,
  resetWebKeyHandlerMock,
  webKeyHandlerState,
} from "@/test-support/mocks/web-key-handler";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);

function renderCounter(props: Partial<Parameters<typeof RoundCounter>[0]> = {}) {
  const onCount = jest.fn();
  const onUndo = jest.fn();
  return {
    onCount,
    onUndo,
    view: renderWithTheme(
      <RoundCounter kind="tawaf" laps={0} onCount={onCount} onUndo={onUndo} {...props} />,
    ),
  };
}

const tile = (kind: "tawaf" | "sai", n: number) =>
  i18n.t(`umrahMode.counter.tileCount.${kind}`, { number: n });

beforeEach(() => {
  resetWebKeyHandlerMock();
  jest.mocked(triggerHaptic).mockClear();
});

describe("RoundCounter", () => {
  it("counts the next circuit from its big tile, with a haptic", async () => {
    const { onCount, view } = renderCounter({ laps: 2 });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: tile("tawaf", 3) }));
    expect(onCount).toHaveBeenCalledTimes(1);
    expect(triggerHaptic).toHaveBeenCalledWith("medium");
  });

  it("ignores an accidental double tap on the big button", async () => {
    const { onCount, view } = renderCounter({ laps: 2 });
    await view;
    const next = screen.getByRole("button", {
      name: i18n.t("umrahMode.counter.next.tawaf", { number: 3 }),
    });
    await fireEvent.press(next);
    await fireEvent.press(next);
    expect(onCount).toHaveBeenCalledTimes(1);
  });

  it("isAccidentalRepeat: only counts within the guard window", () => {
    expect(isAccidentalRepeat(null, 1000)).toBe(false);
    expect(isAccidentalRepeat(1000, 1000 + ROUND_REPEAT_GUARD_MS - 1)).toBe(true);
    expect(isAccidentalRepeat(1000, 1000 + ROUND_REPEAT_GUARD_MS)).toBe(false);
  });

  it("only the next tile is a tap target", async () => {
    const { view } = renderCounter({ laps: 2 });
    await view;
    expect(
      screen.getByRole("button", { name: tile("tawaf", 5) }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it("gives a success haptic on the seventh round, then stops counting", async () => {
    const { onCount, view } = renderCounter({ laps: 6 });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: tile("tawaf", 7) }));
    expect(triggerHaptic).toHaveBeenCalledWith("success");
    expect(onCount).toHaveBeenCalledTimes(1);
  });

  it("undoes the last round", async () => {
    const { onUndo, view } = renderCounter({ laps: 3 });
    await view;
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("umrahMode.counter.undo") }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("counts with Space on desktop web, and not once complete", async () => {
    const { onCount, view } = renderCounter({ laps: 1 });
    await view;
    expect(await pressWebKey(" ")).toBe(true);
    expect(onCount).toHaveBeenCalledTimes(1);
    await renderCounter({ laps: 7 }).view;
    expect(webKeyHandlerState.enabled).toBe(false);
  });

  it("shows the sa'i direction of the next course", async () => {
    await renderCounter({ kind: "sai", laps: 1 }).view;
    expect(screen.getByText(i18n.t("umrahMode.sai.direction.marwah_to_safa"))).toBeTruthy();
  });

  it("is read-only on TV / locked steps", async () => {
    const { onCount, view } = renderCounter({ laps: 0, readOnly: true });
    await view;
    expect(screen.queryByRole("button", { name: i18n.t("umrahMode.counter.undo") })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: tile("tawaf", 1) }));
    expect(onCount).not.toHaveBeenCalled();
  });

  it("formats lap durations as m:ss", () => {
    expect(formatLapDuration(65_000)).toBe("1:05");
    expect(formatLapDuration(-5)).toBe("0:00");
  });
});

describe("RoundCounter edge cases", () => {
  const counter = () =>
    screen.getByLabelText(i18n.t("umrahMode.counter.a11yLabel.tawaf"), { exact: true });
  const runA11yAction = (actionName: string) =>
    act(async () => counter().props.onAccessibilityAction({ nativeEvent: { actionName } }));

  afterEach(() => jest.useRealTimers());

  it.each(["increment", "activate"])("counts on the screen-reader %s action", async (action) => {
    const { onCount, view } = renderCounter({ laps: 2 });
    await view;
    await runA11yAction(action);
    expect(onCount).toHaveBeenCalledTimes(1);
  });

  it("undoes on the screen-reader decrement action and ignores other actions", async () => {
    const { onCount, onUndo, view } = renderCounter({ laps: 2 });
    await view;
    await runA11yAction("magicTap");
    expect(onCount).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    await runA11yAction("decrement");
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("does not count past seven or undo below zero", async () => {
    const done = renderCounter({ laps: 7 });
    await done.view;
    expect(screen.getByText(i18n.t("umrahMode.counter.done.tawaf"))).toBeTruthy();
    await runA11yAction("increment");
    expect(done.onCount).not.toHaveBeenCalled();

    const empty = renderCounter({ laps: 0 });
    await empty.view;
    await runA11yAction("decrement");
    expect(empty.onUndo).not.toHaveBeenCalled();
  });

  it("offers no screen-reader actions when read-only", async () => {
    const { onUndo, view } = renderCounter({ laps: 2, readOnly: true });
    await view;
    expect(counter().props.accessibilityActions).toEqual([]);
    await runA11yAction("decrement");
    expect(onUndo).not.toHaveBeenCalled();
  });

  it("counts with Enter, ignores other keys, focused buttons and key repeat", async () => {
    const { onCount, view } = renderCounter({ laps: 1 });
    await view;
    expect(await pressWebKey("a")).toBeUndefined();
    expect(await pressWebKey(" ", MOCK_INTERACTIVE_TARGET)).toBeUndefined();
    let handled: boolean | undefined;
    await act(async () => {
      handled = (
        webKeyHandlerState.handler as unknown as (e: { key: string; repeat: boolean }) => boolean
      )({ key: " ", repeat: true });
    });
    expect(handled).toBe(true);
    expect(onCount).not.toHaveBeenCalled();
    expect(await pressWebKey("Enter")).toBe(true);
    expect(onCount).toHaveBeenCalledTimes(1);
  });

  it("shows lap durations for done rounds when the timer is on", async () => {
    await renderCounter({ laps: 2, showTimer: true, durations: [65_000] }).view;
    expect(screen.getByText("1:05")).toBeTruthy();
    // Round 2 is done but has no recorded duration — no caption.
    expect(screen.queryAllByText(/^\d+:\d\d$/)).toHaveLength(1);
  });

  it("hides lap durations when the timer is off", async () => {
    await renderCounter({ laps: 2, durations: [65_000] }).view;
    expect(screen.queryByText("1:05")).toBeNull();
  });

  it("ticks a live timer on the next round", async () => {
    jest.useFakeTimers({ now: new Date("2026-03-01T10:00:30.000Z") });
    await renderCounter({
      laps: 1,
      showTimer: true,
      currentStartedAt: "2026-03-01T10:00:00.000Z",
    }).view;
    expect(screen.getByText("0:30")).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByText("0:31")).toBeTruthy();
  });

  it.each([
    ["read-only", { readOnly: true, currentStartedAt: "2026-03-01T10:00:00.000Z" }],
    ["no start time", {}],
  ])("shows no live timer when %s", async (_label, props) => {
    jest.useFakeTimers({ now: new Date("2026-03-01T10:00:30.000Z") });
    await renderCounter({ laps: 1, showTimer: true, ...props }).view;
    expect(screen.queryByText("0:30")).toBeNull();
  });
});
