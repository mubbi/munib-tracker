import type { CircleRole, CircleType } from "@munib-tracker/shared/circles";
import { fireEvent, screen } from "@testing-library/react-native";

import { ManageCircleEntry } from "@/components/circles/manage/manage-circle-entry";
import i18n from "@/i18n";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const LABEL = i18n.t("circles.manage.entry");

beforeEach(() => resetExpoRouterMock());

describe("ManageCircleEntry", () => {
  it.each<[CircleType, CircleRole, boolean]>([
    ["family", "owner", true],
    ["family", "parent", true],
    ["family", "member", false],
    ["partner", "owner", true],
    ["partner", "member", true],
    ["khatm_group", "owner", true],
    ["khatm_group", "admin", true],
    ["khatm_group", "member", false],
  ])("%s · %s → shown: %s", async (type, myRole, shown) => {
    await renderWithTheme(<ManageCircleEntry circleId="c-1" type={type} myRole={myRole} />);
    expect(screen.queryByText(LABEL) != null).toBe(shown);
  });

  it("opens the manage screen for this circle", async () => {
    await renderWithTheme(<ManageCircleEntry circleId="c-9" type="family" myRole="owner" />);
    await fireEvent.press(screen.getByText(LABEL));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/circles/manage",
      params: { circleId: "c-9" },
    });
  });

  it("mentions khatms only for group khatm circles", async () => {
    await renderWithTheme(<ManageCircleEntry circleId="c-1" type="khatm_group" myRole="admin" />);
    expect(screen.getByText(i18n.t("circles.manage.entrySubtitleKhatm"))).toBeTruthy();
  });

  it("is hidden on TV, where circles are read-only", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderWithTheme(<ManageCircleEntry circleId="c-1" type="family" myRole="owner" />);
      expect(screen.queryByText(LABEL)).toBeNull();
    } finally {
      restore();
    }
  });
});
