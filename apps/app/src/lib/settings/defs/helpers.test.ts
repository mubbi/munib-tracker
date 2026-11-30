import * as deviceStore from "@/stores/device-preferences-store";
import { preferencesStore } from "@/stores/preferences-store";

import type { SettingsSnapshot } from "../types";
import {
  deviceToggle,
  NO_VALUE,
  notificationToggle,
  onOff,
  setNotificationPrefs,
  updatePrefs,
} from "./helpers";

const t = ((key: string) => key) as never;

function snap(partial: {
  prefs?: Record<string, unknown>;
  device?: Record<string, unknown>;
}): SettingsSnapshot {
  return {
    prefs: { notificationPrefs: {}, ...partial.prefs },
    device: { ...partial.device },
  } as unknown as SettingsSnapshot;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe("onOff / NO_VALUE", () => {
  it("labels toggles and holds no value", async () => {
    expect(onOff(true, t)).toBe("common.on");
    expect(onOff(false, t)).toBe("common.off");
    expect(NO_VALUE.read()).toBeNull();
    await expect(NO_VALUE.write()).resolves.toBeUndefined();
    expect(NO_VALUE.resettable).toBe(false);
  });
});

describe("store write helpers", () => {
  it("updatePrefs / setNotificationPrefs delegate to the preferences store", async () => {
    const update = jest.spyOn(preferencesStore.getState(), "update").mockResolvedValue(undefined);
    const setNotif = jest
      .spyOn(preferencesStore.getState(), "setNotificationPrefs")
      .mockResolvedValue(undefined);
    await updatePrefs({ timeFormat: "12" });
    await setNotificationPrefs({ masterEnabled: false });
    expect(update).toHaveBeenCalledWith({ timeFormat: "12" });
    expect(setNotif).toHaveBeenCalledWith({ masterEnabled: false });
  });
});

describe("notificationToggle", () => {
  const def = notificationToggle({
    id: "notifications.test",
    titleKey: "x.title",
    key: "masterEnabled",
    fallback: true,
  });

  it("builds an account toggle that reschedules reminders", () => {
    expect(def).toMatchObject({
      group: "notifications",
      scope: "account",
      control: { kind: "toggle" },
      defaultValue: true,
      sideEffects: ["reschedule-reminders"],
      fields: ["prefs.notificationPrefs.masterEnabled"],
    });
    expect(def.summary?.(false, t)).toBe("common.off");
  });

  it("reads the stored value, else the fallback, and is enabled with the master switch", () => {
    expect(def.read(snap({ prefs: { notificationPrefs: { masterEnabled: false } } }))).toBe(false);
    expect(def.read(snap({}))).toBe(true);
    expect(def.enabledWhen?.(snap({ prefs: { notificationPrefs: { masterEnabled: true } } }))).toBe(
      true,
    );
  });

  it("writes through setNotificationPrefs", async () => {
    const setNotif = jest
      .spyOn(preferencesStore.getState(), "setNotificationPrefs")
      .mockResolvedValue(undefined);
    await def.write(false);
    expect(setNotif).toHaveBeenCalledWith({ masterEnabled: false });
  });
});

describe("deviceToggle", () => {
  const def = deviceToggle({
    id: "accessibility.test",
    group: "accessibility",
    titleKey: "x.title",
    key: "hapticsEnabled",
    fallback: true,
  });

  it("builds a device toggle over both device and legacy fields", () => {
    expect(def).toMatchObject({
      scope: "device",
      control: { kind: "toggle" },
      defaultValue: true,
      fields: ["device.hapticsEnabled", "prefs.hapticsEnabled"],
    });
    expect(def.summary?.(true, t)).toBe("common.on");
  });

  it("prefers the device value, then the legacy synced value, then the fallback", () => {
    expect(
      def.read(snap({ device: { hapticsEnabled: false }, prefs: { hapticsEnabled: true } })),
    ).toBe(false);
    expect(def.read(snap({ prefs: { hapticsEnabled: false } }))).toBe(false);
    expect(def.read(snap({}))).toBe(true);
  });

  it("writes the device preference", async () => {
    const set = jest.spyOn(deviceStore, "setDevicePreferences").mockResolvedValue(undefined);
    await def.write(false);
    expect(set).toHaveBeenCalledWith({ hapticsEnabled: false });
  });
});
