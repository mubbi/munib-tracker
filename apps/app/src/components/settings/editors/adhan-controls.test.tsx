import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { ADHAN_STYLES } from "@/lib/adhan-audio";
import * as registry from "@/lib/settings/registry";
import { readSetting } from "@/lib/settings/shortcuts";
import type { AnySettingDef } from "@/lib/settings/types";
import { mockAudioPlayer, resetAudioPlayerMock } from "@/test-support/mocks/audio-player-provider";
import { renderWithTheme } from "@/test-support/render";
import { resetSettingsStores } from "@/test-support/settings";

import { AdhanPreviewRow, AdhanStyleControl } from "./adhan-controls";

jest.mock(
  "@/providers/audio-player-provider",
  () => require("@/test-support/mocks/audio-player-provider").audioPlayerProviderMock,
);
jest.mock(
  "@/lib/notifications/reschedule",
  () => require("@/test-support/mocks/reminder-reschedule").reminderRescheduleMock,
);

const STYLE = "notifications.salah.adhanStyle";
const PREVIEW = "notifications.salah.adhanPreview";
const realGetSetting = registry.getSetting;

/** Serve `id` with `patch` applied (e.g. a def without a subtitle). */
function patchDef(id: string, patch: Partial<AnySettingDef>) {
  jest.spyOn(registry, "getSetting").mockImplementation((x) => {
    const def = realGetSetting(x);
    return x === id && def ? { ...def, ...patch } : def;
  });
}

const second = () => {
  const style = ADHAN_STYLES[1];
  if (!style) throw new Error("expected at least two adhan styles");
  return style;
};

/** The real (mutable) style list, restored after a test trims it to one style. */
const ALL_STYLES = [...ADHAN_STYLES];

beforeEach(async () => {
  ADHAN_STYLES.splice(0, ADHAN_STYLES.length, ...ALL_STYLES);
  resetAudioPlayerMock();
  await resetSettingsStores();
});

afterEach(() => {
  ADHAN_STYLES.splice(0, ADHAN_STYLES.length, ...ALL_STYLES);
  jest.restoreAllMocks();
});

describe("AdhanStyleControl", () => {
  it("saves the picked style and previews it at once", async () => {
    await renderWithTheme(<AdhanStyleControl settingId={STYLE} />);
    expect(screen.getByText(en.settingsPanel.adhanStyle)).toBeTruthy();

    const { id } = second();
    const name = (en.settings.adhanStyles as Record<string, { name: string }>)[id]?.name ?? id;
    await fireEvent.press(screen.getByRole("button", { name }));

    await waitFor(() => expect(readSetting<string>(STYLE)).toBe(id));
    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: `adhan:${id}` })],
      0,
      { sourceHref: "/settings/notifications" },
    );
  });

  it("renders nothing when there is only one style", async () => {
    // `@/lib/adhan-audio` is preloaded by jest.setup, so trim the live array instead of mocking it.
    ADHAN_STYLES.splice(1);
    await renderWithTheme(<AdhanStyleControl settingId={STYLE} />);
    expect(screen.queryByText(en.settingsPanel.adhanStyle)).toBeNull();
    expect(screen.toJSON()).toBeNull();
  });
});

describe("AdhanPreviewRow", () => {
  it("plays the chosen adhan style", async () => {
    await renderWithTheme(<AdhanPreviewRow settingId={PREVIEW} />);
    expect(screen.getByText(en.notif.adhanSub)).toBeTruthy();

    await fireEvent.press(screen.getByText(en.notif.adhanTitle));

    expect(mockAudioPlayer.play).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "adhan:default" })],
      0,
      { sourceHref: "/settings/notifications" },
    );
  });

  it("omits the subtitle when the setting has none", async () => {
    patchDef(PREVIEW, { subtitleKey: undefined });
    await renderWithTheme(<AdhanPreviewRow settingId={PREVIEW} />);
    expect(screen.getByText(en.notif.adhanTitle)).toBeTruthy();
    expect(screen.queryByText(en.notif.adhanSub)).toBeNull();
  });
});
