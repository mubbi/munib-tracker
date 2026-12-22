import { act, fireEvent, screen } from "@testing-library/react-native";

import { RemoteConfigBanner } from "@/components/remote-config/remote-config-banner";
import i18n from "@/i18n";
import { resetRemoteConfig, setRemoteBanner } from "@/test-support/remote-config";
import { renderWithTheme } from "@/test-support/render";

beforeEach(() => resetRemoteConfig());

describe("RemoteConfigBanner (D85)", () => {
  it("renders nothing without a banner", async () => {
    await renderWithTheme(<RemoteConfigBanner />);
    expect(screen.queryByTestId("remote-config-banner")).toBeNull();
  });

  it("shows the ops message under a severity title and dismisses it", async () => {
    setRemoteBanner();
    await renderWithTheme(<RemoteConfigBanner />);
    expect(screen.getByText(i18n.t("remoteConfig.banner.title.warning"))).toBeTruthy();
    expect(screen.getByText("Sync is slow today")).toBeTruthy();

    await fireEvent.press(screen.getByText(i18n.t("common.dismiss")));
    expect(screen.queryByTestId("remote-config-banner")).toBeNull();
  });

  it("keeps a critical banner up (no dismiss) while it is live", async () => {
    setRemoteBanner({ severity: "critical" });
    await renderWithTheme(<RemoteConfigBanner />);
    expect(screen.getByText(i18n.t("remoteConfig.banner.title.critical"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("common.dismiss"))).toBeNull();
  });

  it("disappears when ops clear it", async () => {
    setRemoteBanner({ severity: "info" });
    await renderWithTheme(<RemoteConfigBanner />);
    expect(screen.getByTestId("remote-config-banner")).toBeTruthy();
    await act(async () => resetRemoteConfig());
    expect(screen.queryByTestId("remote-config-banner")).toBeNull();
  });
});
