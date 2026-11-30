import { fireEvent, screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import * as registry from "@/lib/settings/registry";
import type { AnySettingDef } from "@/lib/settings/types";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { FastingIntentTimeEditor, FastingKindsEditor } from "./fasting-editors";

const KINDS = "fiqh.fasting.kinds";
const INTENT = "notifications.fasting.intentTime";
const realGetSetting = registry.getSetting;
const mockWrite = jest.fn(async () => undefined);

/** Serve `id` with `patch`, writing into `mockWrite` (no store write, no side effects). */
function serveDef(id: string, patch: Partial<AnySettingDef> = {}) {
  jest.spyOn(registry, "getSetting").mockImplementation((x) => {
    const def = realGetSetting(x);
    return x === id && def ? { ...def, write: mockWrite, sideEffects: [], ...patch } : def;
  });
}

beforeEach(() => mockWrite.mockClear());

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("FastingKindsEditor", () => {
  it("shows the followed kinds and removes one when toggled", async () => {
    serveDef(KINDS, { read: () => ["monday", "thursday"] });
    await renderWithTheme(<FastingKindsEditor settingId={KINDS} />);

    expect(screen.getByText(en.voluntaryFasting.settings.title)).toBeTruthy();
    expect(screen.getByText(en.voluntaryFasting.settings.kindsHint)).toBeTruthy();
    const monday = screen.getByRole("switch", { name: en.voluntaryFasting.kind.monday });
    expect(monday.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    await fireEvent.press(monday);

    expect(mockWrite).toHaveBeenCalledWith(["thursday"]);
  });

  it("adds a kind that is not followed yet", async () => {
    serveDef(KINDS, { read: () => ["monday"] });
    await renderWithTheme(<FastingKindsEditor settingId={KINDS} />);

    await fireEvent.press(screen.getByRole("switch", { name: en.voluntaryFasting.kind.ashura }));

    expect(mockWrite).toHaveBeenCalledWith(expect.arrayContaining(["monday", "ashura"]));
  });

  it("greys the chips out while the setting is disabled and hides a missing subtitle", async () => {
    serveDef(KINDS, { subtitleKey: undefined, enabledWhen: () => false });
    await renderWithTheme(<FastingKindsEditor settingId={KINDS} />);

    expect(screen.queryByText(en.voluntaryFasting.settings.kindsHint)).toBeNull();
    expect(
      screen.getByRole("switch", { name: en.voluntaryFasting.kind.monday }).props
        .accessibilityState,
    ).toEqual(expect.objectContaining({ disabled: true }));
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("still lists every followable fast, but never the Dawud or generic kinds", async () => {
      await renderWithTheme(<FastingKindsEditor settingId={KINDS} />);
      expect(
        screen.getByRole("switch", { name: en.voluntaryFasting.kind.dhul_hijjah_nine }),
      ).toBeTruthy();
      expect(screen.queryByRole("switch", { name: en.voluntaryFasting.kind.dawud })).toBeNull();
      expect(screen.queryByRole("switch", { name: en.voluntaryFasting.kind.other })).toBeNull();
    });
  });
});

describe("FastingIntentTimeEditor", () => {
  it("labels the fixed times in 24-hour format plus 'After Isha', and writes a choice", async () => {
    serveDef(INTENT, { enabledWhen: () => true });
    await renderWithTheme(<FastingIntentTimeEditor settingId={INTENT} />);
    await setPreferences({ timeFormat: "24" });

    expect(screen.getByText(en.voluntaryFasting.settings.intentTime)).toBeTruthy();
    expect(screen.getByText("20:00")).toBeTruthy();
    expect(screen.getByText("22:00")).toBeTruthy();
    await fireEvent.press(screen.getByText(en.voluntaryFasting.settings.afterIsha));

    expect(mockWrite).toHaveBeenCalledWith("isha+30");
  });

  it("follows the 12-hour time format", async () => {
    serveDef(INTENT);
    await renderWithTheme(<FastingIntentTimeEditor settingId={INTENT} />);
    await setPreferences({ timeFormat: "12" });

    expect(screen.getByText(/^8:00\sPM$/)).toBeTruthy();
  });

  it("blocks changes while reminders are off", async () => {
    serveDef(INTENT, { enabledWhen: () => false });
    await renderWithTheme(<FastingIntentTimeEditor settingId={INTENT} />);

    const block = screen.getByText(en.voluntaryFasting.settings.intentTime);
    let node = block.parent;
    while (node && node.props.pointerEvents === undefined) node = node.parent;
    expect(node?.props.pointerEvents).toBe("none");
  });
});
