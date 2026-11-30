import { screen } from "@testing-library/react-native";

import en from "@/i18n/en.json";
import { getSetting } from "@/lib/settings/registry";
import { renderWithTheme } from "@/test-support/render";

import { InfoNote } from "./info-note";

jest.mock("@/lib/settings/registry", () => ({ getSetting: jest.fn() }));

const mockedGetSetting = getSetting as jest.Mock;

describe("InfoNote", () => {
  beforeEach(() => mockedGetSetting.mockReset());

  it("renders nothing for an unknown setting", async () => {
    mockedGetSetting.mockReturnValue(undefined);
    await renderWithTheme(<InfoNote settingId="nope" />);
    expect(mockedGetSetting).toHaveBeenCalledWith("nope");
    expect(screen.toJSON()).toBeNull();
  });

  it("reads its title and subtitle as one accessible note", async () => {
    mockedGetSetting.mockReturnValue({
      titleKey: "settingsPanel.motionInfo",
      subtitleKey: "settingsPanel.motionInfoSub",
    });
    await renderWithTheme(<InfoNote settingId="accessibility.motionInfo" />);
    expect(
      screen.getByLabelText(`${en.settingsPanel.motionInfo}. ${en.settingsPanel.motionInfoSub}`),
    ).toBeTruthy();
    expect(screen.getByText(en.settingsPanel.motionInfo)).toBeTruthy();
    expect(screen.getByText(en.settingsPanel.motionInfoSub)).toBeTruthy();
  });

  it("shows only the title when the setting has no subtitle", async () => {
    mockedGetSetting.mockReturnValue({ titleKey: "settingsPanel.screenReaderTips" });
    await renderWithTheme(<InfoNote settingId="accessibility.screenReader" />);
    expect(screen.getByLabelText(en.settingsPanel.screenReaderTips)).toBeTruthy();
    expect(screen.getByText(en.settingsPanel.screenReaderTips)).toBeTruthy();
    expect(screen.queryByText(en.settingsPanel.screenReaderTipsSub)).toBeNull();
  });
});
