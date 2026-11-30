import { act, fireEvent, screen } from "@testing-library/react-native";

import {
  REPEAT_DELAY_MS,
  REPEAT_INTERVAL_MS,
  WallClockPicker,
} from "@/components/ui/wall-clock-picker";
import { tvDp } from "@/constants/tv-density";
import { useTimeFormat } from "@/hooks/use-time-format";
import i18n from "@/i18n";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/hooks/use-time-format", () => ({ useTimeFormat: jest.fn(() => "12") }));
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const renderPicker = async (hour: number, minute: number) => {
  const onChange = jest.fn();
  await renderWithTheme(<WallClockPicker value={{ hour, minute }} onChange={onChange} />);
  return onChange;
};

afterEach(() => {
  jest.mocked(useTimeFormat).mockReturnValue("12");
  jest.useRealTimers();
});

describe("WallClockPicker typed hour (web)", () => {
  usePlatform({ OS: "web" });

  const typeHour = async (text: string) => {
    const hour = screen.getByTestId("wall-clock-input-hour");
    await fireEvent(hour, "focus");
    await fireEvent.changeText(hour, text);
    await fireEvent(hour, "submitEditing");
  };

  it("keeps the current period for a typed 12-hour hour", async () => {
    const onChange = await renderPicker(19, 30);

    await typeHour("9");

    expect(onChange).toHaveBeenLastCalledWith({ hour: 21, minute: 30 });
  });

  it("takes a typed 24-hour hour as is", async () => {
    jest.mocked(useTimeFormat).mockReturnValue("24");
    const onChange = await renderPicker(7, 30);

    await typeHour("18");

    expect(onChange).toHaveBeenLastCalledWith({ hour: 18, minute: 30 });
  });

  it("commits once: a blur after submitting has nothing left to apply", async () => {
    const onChange = await renderPicker(7, 30);

    await typeHour("9");
    await fireEvent(screen.getByTestId("wall-clock-input-hour"), "blur");

    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("ignores a blur that was never preceded by editing", async () => {
    const onChange = await renderPicker(7, 30);

    await fireEvent(screen.getByTestId("wall-clock-input-min"), "blur");

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("WallClockPicker hold on the down arrow", () => {
  beforeEach(() => jest.useFakeTimers());

  it("taps hours down by one and holding repeats −1", async () => {
    jest.mocked(useTimeFormat).mockReturnValue("24");
    const onChange = await renderPicker(7, 30);
    const down = screen.getByLabelText(
      i18n.t("bedtime.decrease", { unit: i18n.t("bedtime.hour") }),
    );

    // A stray release with no hold in flight is harmless.
    await fireEvent(down, "pressOut");
    expect(onChange).not.toHaveBeenCalled();

    await fireEvent(down, "pressIn");
    await act(async () => jest.advanceTimersByTime(REPEAT_DELAY_MS + REPEAT_INTERVAL_MS));
    await fireEvent(down, "pressOut");

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenNthCalledWith(1, { hour: 6, minute: 30 });
  });
});

describe("WallClockPicker unmounted mid-hold", () => {
  beforeEach(() => jest.useFakeTimers());

  it("cancels the pending repeat", async () => {
    const onChange = jest.fn();
    const view = await renderWithTheme(
      <WallClockPicker value={{ hour: 7, minute: 30 }} onChange={onChange} />,
    );
    await fireEvent(
      screen.getByLabelText(i18n.t("bedtime.increase", { unit: i18n.t("bedtime.min") })),
      "pressIn",
    );

    await view.unmount();
    await act(async () => jest.advanceTimersByTime(REPEAT_DELAY_MS + REPEAT_INTERVAL_MS * 2));

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("WallClockPicker on TV", () => {
  usePlatform({ isTV: true });
  beforeEach(() => jest.useFakeTimers());

  it("never auto-repeats a held D-pad Select", async () => {
    const onChange = await renderPicker(7, 30);
    const up = screen.getByLabelText(i18n.t("bedtime.increase", { unit: i18n.t("bedtime.min") }));

    await fireEvent(up, "pressIn");
    await act(async () => jest.advanceTimersByTime(REPEAT_DELAY_MS + REPEAT_INTERVAL_MS * 3));
    expect(onChange).not.toHaveBeenCalled();

    await fireEvent.press(up);
    expect(onChange).toHaveBeenCalledWith({ hour: 7, minute: 35 });
  });

  it("widens the AM/PM control for the couch", async () => {
    await renderPicker(7, 30);

    const widths = screen.container
      .queryAll((node) => typeof node.type === "string")
      .map((node) => flattenStyle(node.props.style).minWidth);
    expect(widths).toContain(tvDp(240));
    expect(widths).not.toContain(tvDp(160));
  });
});
