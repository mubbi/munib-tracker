import { screen } from "@testing-library/react-native";

import { CircleAccountGate } from "@/components/circles/account-gate";
import i18n from "@/i18n";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/auth/social-login-buttons", () => ({
  SocialLoginButtons: require("@/test-support/mocks/stub-component").stubComponent(
    "sign-in buttons",
  ),
}));

const t = (key: string) => i18n.t(key);

describe("CircleAccountGate", () => {
  const onPlatform = usePlatformSwitch();

  it("explains why circles need an account and offers sign-in", async () => {
    await renderWithTheme(<CircleAccountGate />);
    expect(screen.getByText(t("circles.gate.title"))).toBeTruthy();
    expect(screen.getByText(t("circles.gate.body"))).toBeTruthy();
    expect(screen.getByText("sign-in buttons")).toBeTruthy();
  });

  it("takes a screen's own title and message (public khatm browse, D90)", async () => {
    await renderWithTheme(<CircleAccountGate title="Browse title" message="Browse body" />);
    expect(screen.getByText("Browse title")).toBeTruthy();
    expect(screen.getByText("Browse body")).toBeTruthy();
    expect(screen.queryByText(t("circles.gate.title"))).toBeNull();
  });

  it("points to a phone on TV instead of showing sign-in buttons", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(<CircleAccountGate />);
    expect(screen.getByText(t("circles.gate.tv"))).toBeTruthy();
    expect(screen.queryByText("sign-in buttons")).toBeNull();
  });
});
