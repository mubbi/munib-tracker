import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import type { NotificationPreferences, UserPreferences } from "@munib-tracker/shared/types";

import { DEFAULT_ADHAN_STYLE } from "@/lib/adhan-audio";
import { requestExactAlarmPermission } from "@/lib/notifications/exact-alarm";
import { devicePreferencesStore } from "@/stores/device-preferences-store";
import { preferencesStore } from "@/stores/preferences-store";
import { defined } from "@/test-support/assert";
import { resetSettingsStores } from "@/test-support/settings";

import { disableNotifications, enableNotifications } from "../actions";
import { getSettingsSnapshot } from "../snapshot";
import type { AnySettingDef, SettingsSnapshot } from "../types";
import { NOTIFICATION_SETTINGS } from "./notifications";

jest.mock("../actions", () => ({
  enableNotifications: jest.fn(async () => ({ granted: true })),
  disableNotifications: jest.fn(async () => undefined),
}));
jest.mock("@/lib/notifications/exact-alarm", () => ({
  requestExactAlarmPermission: jest.fn(async () => true),
}));

const t = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as never;

function def(id: string): AnySettingDef {
  return defined(
    NOTIFICATION_SETTINGS.find((d) => d.id === id),
    id,
  );
}

function snap(
  prefs: Partial<UserPreferences> = {},
  notificationPrefs: Partial<NotificationPreferences> = {},
): SettingsSnapshot {
  return {
    prefs: {
      ...DEFAULT_USER_PREFERENCES,
      ...prefs,
      notificationPrefs: { ...DEFAULT_USER_PREFERENCES.notificationPrefs, ...notificationPrefs },
    },
    device: {},
    companion: { revisionReminder: true },
  } as unknown as SettingsSnapshot;
}

const prefs = () => preferencesStore.getState().prefs;

beforeEach(async () => {
  jest.clearAllMocks();
  await resetSettingsStores();
});

describe("master switch", () => {
  it("turning it on runs the shared enable flow; off runs disable", async () => {
    const master = def("notifications.master");
    await master.write(true);
    expect(enableNotifications).toHaveBeenCalledTimes(1);
    expect(disableNotifications).not.toHaveBeenCalled();
    await master.write(false);
    expect(disableNotifications).toHaveBeenCalledTimes(1);
  });

  it("every row is hidden on TV unless it says otherwise", () => {
    expect(def("notifications.master").available?.({ tv: true } as never)).toBe(false);
    expect(def("notifications.master").available?.({ tv: false } as never)).toBe(true);
  });
});

describe("Salah & adhan rows", () => {
  it("adhan style reads the default when unset, writes and summarises", async () => {
    const style = def("notifications.salah.adhanStyle");
    expect(style.read(snap())).toBe(DEFAULT_ADHAN_STYLE);
    await style.write("makkah");
    expect(prefs().adhanStyleId).toBe("makkah");
    expect(style.read(getSettingsSnapshot())).toBe("makkah");
    expect(style.summary?.("makkah", t)).toBe("settings.adhanStyles.makkah.name");
  });

  it("precise adhan asks for the exact-alarm permission before turning on", async () => {
    const precise = def("notifications.salah.preciseAdhan");
    await precise.write(true);
    expect(requestExactAlarmPermission).toHaveBeenCalledTimes(1);
    expect(devicePreferencesStore.getState().prefs.preciseAdhan).toBe(true);
  });

  it("precise adhan stays off when the permission is refused", async () => {
    (requestExactAlarmPermission as jest.Mock).mockResolvedValueOnce(false);
    await def("notifications.salah.preciseAdhan").write(true);
    expect(devicePreferencesStore.getState().prefs.preciseAdhan).toBeUndefined();
  });

  it("precise adhan turns off without asking", async () => {
    await def("notifications.salah.preciseAdhan").write(false);
    expect(requestExactAlarmPermission).not.toHaveBeenCalled();
    expect(devicePreferencesStore.getState().prefs.preciseAdhan).toBe(false);
  });

  it("focus-lock confirm needs the master switch and focus lock on", () => {
    const row = def("notifications.salah.focusLockConfirm");
    const on = { masterEnabled: true };
    expect(row.enabledWhen?.(snap({ focusLock: { enabled: true } as never }, on))).toBe(true);
    expect(row.enabledWhen?.(snap({ focusLock: { enabled: false } as never }, on))).toBe(false);
    expect(row.enabledWhen?.(snap({}, on))).toBe(false);
    expect(
      row.enabledWhen?.(snap({ focusLock: { enabled: true } as never }, { masterEnabled: false })),
    ).toBe(false);
  });

  it("iqamah needs the master switch and a home masjid", () => {
    const row = def("notifications.salah.iqamah");
    const masjid = { homeMasjid: { id: "m1" } as never };
    expect(row.enabledWhen?.(snap(masjid, { masterEnabled: true }))).toBe(true);
    expect(row.enabledWhen?.(snap({}, { masterEnabled: true }))).toBe(false);
    expect(row.enabledWhen?.(snap(masjid, { masterEnabled: false }))).toBe(false);
  });

  it("preferred-time reminder shows only once a school is chosen", () => {
    const row = def("notifications.salah.preferredTime");
    expect(row.visibleWhen?.(snap({ madhhab: "hanafi" }))).toBe(true);
    expect(row.visibleWhen?.(snap({ madhhab: null }))).toBe(false);
  });

  it("sunnah alerts follow the master and sunnah toggles", () => {
    const witr = def("notifications.salah.alert.witr");
    expect(witr.enabledWhen?.(snap({}, { masterEnabled: true, sunnahPrayer: true }))).toBe(true);
    expect(witr.enabledWhen?.(snap({}, { masterEnabled: true, sunnahPrayer: false }))).toBe(false);
    expect(witr.enabledWhen?.(snap({}, { masterEnabled: false, sunnahPrayer: true }))).toBe(false);
  });
});

describe("reminder offsets", () => {
  it("formats before / at / after", () => {
    const offset = def("notifications.salah.offset.fajr");
    expect(offset.summary?.(0, t)).toBe("reminderOffsets.atTime");
    expect(offset.summary?.(-10, t)).toBe('reminderOffsets.before:{"count":10}');
    expect(offset.summary?.(5, t)).toBe('reminderOffsets.after:{"count":5}');
  });

  it("stores a non-zero offset and drops it again at zero", async () => {
    const offset = def("notifications.salah.offset.asr");
    await offset.write(-10);
    expect(prefs().prayerReminderOffsets).toEqual({ asr: -10 });
    expect(offset.read(getSettingsSnapshot())).toBe(-10);
    await offset.write(0);
    expect(prefs().prayerReminderOffsets).toEqual({});
    expect(offset.read(getSettingsSnapshot())).toBe(0);
  });
});

describe("zikr and Qur'an rows", () => {
  it("bedtime reads 22:30 when unset, is stored and shown as-is", async () => {
    const bedtime = def("notifications.zikr.bedtime");
    expect(bedtime.read(snap({ bedtime: undefined }))).toBe("22:30");
    await bedtime.write("23:15");
    expect(prefs().bedtime).toBe("23:15");
    expect(bedtime.read(getSettingsSnapshot())).toBe("23:15");
    expect(bedtime.summary?.("23:15", t)).toBe("23:15");
  });

  it("bedtime needs the master switch and the before-sleep reminder", () => {
    const bedtime = def("notifications.zikr.bedtime");
    expect(bedtime.enabledWhen?.(snap({}, { masterEnabled: true, beforeSleep: true }))).toBe(true);
    expect(bedtime.enabledWhen?.(snap({}, { masterEnabled: true, beforeSleep: false }))).toBe(
      false,
    );
    expect(bedtime.enabledWhen?.(snap({}, { masterEnabled: false, beforeSleep: true }))).toBe(
      false,
    );
  });

  it("revision reminder writes the Qur'an practice field", async () => {
    const reminder = def("notifications.quran.revisionReminder");
    await reminder.write(true);
    expect(reminder.read(getSettingsSnapshot())).toBe(true);
    await reminder.write(false);
    expect(reminder.read(getSettingsSnapshot())).toBe(false);
  });
});

describe("per-prayer alerts", () => {
  it("an obligatory alert follows the Salah toggle until overridden", async () => {
    const fajr = def("notifications.salah.alert.fajr");
    const off = snap({ prayerAlerts: { fajr: false } }, { prayer: true });
    expect(fajr.read(off)).toBe(false);
    // The default ignores the override and follows the category toggle.
    expect(typeof fajr.defaultValue === "function" && fajr.defaultValue(off)).toBe(true);
    await fajr.write(false);
    expect(prefs().prayerAlerts?.fajr).toBe(false);
    expect(fajr.read(getSettingsSnapshot())).toBe(false);
  });

  it("obligatory rows need the master switch and the Salah toggle", () => {
    const fajr = def("notifications.salah.alert.fajr");
    expect(fajr.enabledWhen?.(snap({}, { masterEnabled: true, prayer: true }))).toBe(true);
    expect(fajr.enabledWhen?.(snap({}, { masterEnabled: true, prayer: false }))).toBe(false);
    expect(fajr.enabledWhen?.(snap({}, { masterEnabled: false, prayer: true }))).toBe(false);
  });
});

describe("device-scoped rows", () => {
  it("precise adhan reads the device value first, then the legacy synced value", () => {
    const precise = def("notifications.salah.preciseAdhan");
    const legacyOn = snap({}, { preciseAdhan: true });
    expect(precise.read(legacyOn)).toBe(true);
    expect(precise.read({ ...legacyOn, device: { preciseAdhan: false } })).toBe(false);
    expect(precise.read(snap())).toBe(false);
  });

  it("precise adhan is offered on Android phones only", () => {
    const precise = def("notifications.salah.preciseAdhan");
    expect(precise.available?.({ os: "android", tv: false } as never)).toBe(true);
    expect(precise.available?.({ os: "android", tv: true } as never)).toBe(false);
    expect(precise.available?.({ os: "ios", tv: false } as never)).toBe(false);
  });

  it("live activity reads device first, writes the device preference", async () => {
    const live = def("notifications.salah.liveActivity");
    expect(live.read(snap({ liveActivityEnabled: true }))).toBe(true);
    expect(
      live.read({ ...snap({ liveActivityEnabled: true }), device: { liveActivityEnabled: false } }),
    ).toBe(false);
    expect(live.read(snap())).toBe(false);
    await live.write(true);
    expect(devicePreferencesStore.getState().prefs.liveActivityEnabled).toBe(true);
  });

  it("live activity needs Android or ActivityKit on a native phone", () => {
    const live = def("notifications.salah.liveActivity");
    const ctx = (over: Record<string, unknown>) =>
      ({ native: true, os: "ios", tv: false, liveActivitySupported: false, ...over }) as never;
    expect(live.available?.(ctx({ os: "android" }))).toBe(true);
    expect(live.available?.(ctx({ liveActivitySupported: true }))).toBe(true);
    expect(live.available?.(ctx({}))).toBe(false);
    expect(live.available?.(ctx({ native: false, os: "android" }))).toBe(false);
  });
});
