import type { FocusLockPrefs } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import { focusLockCapability, focusLockPlatform } from "@/lib/focus-lock/native";
import { preferencesStore } from "@/stores/preferences-store";
import { makeFocusPrefs } from "@/test-support/focus-lock";
import { setPreferences } from "@/test-support/preferences";
import { renderWithProviders } from "@/test-support/render";
import { resetSettingsStores } from "@/test-support/settings";

import { FocusLockSettingsForm } from "./focus-lock-settings-form";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/lib/focus-lock/native", () => ({
  ...jest.requireActual("@/lib/focus-lock/native"),
  focusLockCapability: jest.fn(() => "soft"),
  focusLockPlatform: jest.fn(() => "android"),
}));

const t = i18n.t.bind(i18n);

beforeEach(async () => {
  await resetSettingsStores();
});

describe("FocusLockSettingsForm", () => {
  it("shows the six Salah windows as one chip group and toggles a window off", async () => {
    await renderWithProviders(<FocusLockSettingsForm iqamahAvailable={false} />);
    const fajr = screen.getByRole("checkbox", { name: t("prayers.fajr") });
    expect(fajr.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole("checkbox", { name: t("focusLock.jumuah") })).toBeTruthy();

    await act(async () => {
      await fireEvent.press(fajr);
    });
    expect(preferencesStore.getState().prefs.focusLock?.prayers).not.toContain("fajr");
  });

  it("read-only (TV): chips can't change the plan", async () => {
    await renderWithProviders(<FocusLockSettingsForm iqamahAvailable={false} readOnly />);
    expect(
      screen.getByRole("checkbox", { name: t("prayers.isha") }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});

describe("FocusLockSettingsForm — every control", () => {
  const saved = () => preferencesStore.getState().prefs.focusLock as FocusLockPrefs;
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  /** Renders, then seeds the prefs (the providers re-hydrate preferences on mount). */
  async function renderForm(
    focusLock: Partial<FocusLockPrefs> = {},
    props: { iqamahAvailable?: boolean; readOnly?: boolean } = {},
  ) {
    await renderWithProviders(
      <FocusLockSettingsForm
        iqamahAvailable={props.iqamahAvailable ?? false}
        readOnly={props.readOnly}
      />,
    );
    await setPreferences({ focusLock: makeFocusPrefs(focusLock) });
  }

  const press = async (name: string) => {
    await act(async () => {
      await fireEvent.press(screen.getByLabelText(name));
    });
  };

  beforeEach(() => {
    jest.mocked(focusLockCapability).mockReturnValue("soft");
    jest.mocked(focusLockPlatform).mockReturnValue("android");
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("offers the Iqamah anchor only with home-masjid times, and saves it", async () => {
    await renderForm({}, { iqamahAvailable: true });
    expect(screen.getByText(t("focusLock.form.anchorHint"))).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("radio", { name: t("focusLock.form.anchor.iqamah") }));
    });
    expect(saved().start.anchor).toBe("iqamah");
  });

  it("hides the anchor choice without home-masjid times", async () => {
    await renderForm();
    expect(screen.queryByText(t("focusLock.form.anchorTitle"))).toBeNull();
  });

  it("steps the offset, window length, Jumu'ah length and emergency allowance", async () => {
    await renderForm();
    await press(t("common.decrease", { label: t("focusLock.form.offset") }));
    expect(saved().start.offsetMin).toBe(-5);
    await press(t("common.increase", { label: t("focusLock.form.duration") }));
    expect(saved().durationMin).toBe(25);
    await press(t("common.increase", { label: t("focusLock.form.jumuahDuration") }));
    expect(saved().jumuahDurationMin).toBe(65);
    await press(t("common.decrease", { label: t("focusLock.form.emergency") }));
    expect(saved().emergencyUnlocksPerDay).toBe(1);
  });

  it("clamps a step at the upper bound", async () => {
    await renderForm({ durationMin: 58 });
    await press(t("common.increase", { label: t("focusLock.form.duration") }));
    expect(saved().durationMin).toBe(60);
  });

  it("clamps a step at the lower bound", async () => {
    await renderForm({ start: { anchor: "adhan", offsetMin: -12 } });
    await press(t("common.decrease", { label: t("focusLock.form.offset") }));
    expect(saved().start.offsetMin).toBe(-15);
  });

  it("hides the Jumu'ah length when Jumu'ah isn't a window", async () => {
    await renderForm({ prayers: ["fajr", "dhuhr"] });
    expect(screen.queryByText(t("focusLock.form.jumuahDuration"))).toBeNull();
    expect(screen.getByText(t("focusLock.form.duration"))).toBeTruthy();
  });

  it("changes the unlock mode and its hint", async () => {
    await renderForm();
    expect(screen.getByText(t("focusLock.form.modeHint.gentle"))).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("radio", { name: t("focusLock.form.mode.strict") }));
    });
    expect(saved().unlockMode).toBe("strict");
    expect(screen.getByText(t("focusLock.form.modeHint.strict"))).toBeTruthy();
  });

  it.each([
    ["ios", "hard", "focusLock.form.modeHint.gentleIos"],
    ["ios", "soft", "focusLock.form.modeHint.gentle"],
    ["android", "hard", "focusLock.form.modeHint.gentle"],
  ] as const)("gentle hint on %s with a %s lock", async (platform, capability, key) => {
    jest.mocked(focusLockPlatform).mockReturnValue(platform);
    jest.mocked(focusLockCapability).mockReturnValue(capability);
    await renderForm({ unlockMode: "gentle" });
    expect(screen.getByText(t(key))).toBeTruthy();
  });

  it("firm mode never shows the iOS gentle hint", async () => {
    jest.mocked(focusLockPlatform).mockReturnValue("ios");
    jest.mocked(focusLockCapability).mockReturnValue("hard");
    await renderForm({ unlockMode: "firm" });
    expect(screen.getByText(t("focusLock.form.modeHint.firm"))).toBeTruthy();
  });

  it("toggles pausing during excused periods", async () => {
    await renderForm();
    await press(t("focusLock.form.pauseExcused"));
    expect(saved().pauseWhileExcused).toBe(false);
  });

  it("'Weekdays only' reveals the weekend chips, which edit the weekend", async () => {
    await renderForm({ schedule: { weekendDays: [3] } });
    expect(screen.queryByText(t("focusLock.form.weekendDaysTitle"))).toBeNull();
    await press(t("focusLock.form.weekdaysOnly"));
    expect(saved().schedule.weekdaysOnly).toBe(true);
    expect(screen.getByText(t("focusLock.form.weekendDaysTitle"))).toBeTruthy();

    const wednesday = screen.getByRole("checkbox", { name: "Wednesday" });
    expect(wednesday.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText("Wed")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("checkbox", { name: "Thursday" }));
    });
    expect(saved().schedule.weekendDays).toEqual([3, 4]);
  });

  it("a custom weekend offers 'use my region's weekend', which drops the custom days", async () => {
    await renderForm({ schedule: { weekdaysOnly: true, weekendDays: [3] } });
    await press(t("focusLock.form.weekendReset"));
    expect(saved().schedule.weekendDays).toBeUndefined();
    expect(saved().schedule.weekdaysOnly).toBe(true);
  });

  it("the region's own weekend offers no reset", async () => {
    await renderForm({ schedule: { weekdaysOnly: true } });
    expect(screen.getByText(t("focusLock.form.weekendDaysTitle"))).toBeTruthy();
    expect(screen.queryByLabelText(t("focusLock.form.weekendReset"))).toBeNull();
  });

  it("custom days equal to the region default offer no reset", async () => {
    await renderForm({ schedule: { weekdaysOnly: true } });
    // Read the region default off the chips, then store exactly those days.
    const days = screen
      .getAllByRole("checkbox")
      .filter((chip) => chip.props.accessibilityState?.checked)
      .map((chip) => WEEKDAYS.indexOf(chip.props.accessibilityLabel as string))
      .filter((day) => day >= 0);
    expect(days.length).toBeGreaterThan(0);
    await setPreferences({
      focusLock: makeFocusPrefs({ schedule: { weekdaysOnly: true, weekendDays: days } }),
    });
    expect(screen.getByText(t("focusLock.form.weekendDaysTitle"))).toBeTruthy();
    expect(screen.queryByLabelText(t("focusLock.form.weekendReset"))).toBeNull();
  });

  it("a same-sized but different custom weekend still offers the reset", async () => {
    await renderForm({ schedule: { weekdaysOnly: true } });
    const regionCount = screen
      .getAllByRole("checkbox")
      .filter(
        (chip) =>
          chip.props.accessibilityState?.checked &&
          WEEKDAYS.includes(chip.props.accessibilityLabel as string),
      ).length;
    // Weekdays 1..n (Mon…) never match a region default of the same size.
    const custom = Array.from({ length: regionCount }, (_, i) => i + 1);
    await setPreferences({
      focusLock: makeFocusPrefs({ schedule: { weekdaysOnly: true, weekendDays: custom } }),
    });
    expect(screen.getByLabelText(t("focusLock.form.weekendReset"))).toBeTruthy();
  });

  it("keeps at least one working day: a sixth weekend day disables the last chip", async () => {
    await renderForm({ schedule: { weekdaysOnly: true, weekendDays: [0, 1, 2, 3, 4, 5] } });
    expect(
      screen.getByRole("checkbox", { name: "Saturday" }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByRole("checkbox", { name: "Friday" }).props.accessibilityState,
    ).not.toMatchObject({ disabled: true });
  });

  it("numbers the weekdays when Intl can't name them", async () => {
    const RealFormat = Intl.DateTimeFormat;
    await renderForm();
    jest.spyOn(Intl, "DateTimeFormat").mockImplementation(((
      locale?: string | string[],
      options?: Intl.DateTimeFormatOptions,
    ) => {
      if (options?.weekday) throw new RangeError("no weekday names");
      return new RealFormat(locale, options);
    }) as typeof Intl.DateTimeFormat);
    await setPreferences({ focusLock: makeFocusPrefs({ schedule: { weekdaysOnly: true } }) });
    expect(screen.getByRole("checkbox", { name: "1" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "7" })).toBeTruthy();
  });

  it("read-only: values as text, switches and segments disabled, no reset link", async () => {
    await renderForm(
      { schedule: { weekdaysOnly: true, weekendDays: [3] } },
      { readOnly: true, iqamahAvailable: true },
    );
    expect(
      screen.queryByLabelText(t("common.increase", { label: t("focusLock.form.duration") })),
    ).toBeNull();
    expect(screen.getByText("20")).toBeTruthy();
    expect(screen.getByRole("switch", { name: t("focusLock.form.weekdaysOnly") })).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: t("focusLock.form.mode.firm") }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.queryByLabelText(t("focusLock.form.weekendReset"))).toBeNull();
  });
});
