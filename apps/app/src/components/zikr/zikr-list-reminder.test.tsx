import { fireEvent, screen } from "@testing-library/react-native";

import { DEFAULT_LIST_REMINDER_TIME, ZikrListReminder } from "@/components/zikr/zikr-list-reminder";
import i18n from "@/i18n";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/hooks/use-time-format", () => ({ useTimeFormat: () => "24" }));
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const t = i18n.t.bind(i18n);
const reminderSwitch = () => screen.getByRole("switch", { name: t("zikrLists.reminder.title") });
const increaseHour = () =>
  screen.getByLabelText(t("bedtime.increase", { unit: t("bedtime.hour") }));

async function renderReminder(time: string | undefined) {
  const onChange = jest.fn();
  await renderWithTheme(<ZikrListReminder time={time} onChange={onChange} />);
  return onChange;
}

describe("ZikrListReminder", () => {
  it("is off with no time picker when the list has no reminder", async () => {
    await renderReminder(undefined);
    expect(reminderSwitch()).not.toBeChecked();
    expect(screen.queryByText(t("zikrLists.reminder.timeLabel"))).toBeNull();
  });

  it("suggests the default time when switched on", async () => {
    const onChange = await renderReminder(undefined);
    await fireEvent.press(reminderSwitch());
    expect(onChange).toHaveBeenCalledWith(DEFAULT_LIST_REMINDER_TIME);
  });

  it("clears the reminder when switched off", async () => {
    const onChange = await renderReminder("06:30");
    expect(reminderSwitch()).toBeChecked();
    await fireEvent.press(reminderSwitch());
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it("shows the set time and reports a changed one as HH:mm", async () => {
    const onChange = await renderReminder("06:30");
    expect(screen.getByText(t("zikrLists.reminder.timeLabel"))).toBeTruthy();
    expect(screen.getByLabelText(`${t("bedtime.hour")}, 06`)).toBeTruthy();

    await fireEvent.press(increaseHour());
    expect(onChange).toHaveBeenCalledWith("07:30");
  });
});
