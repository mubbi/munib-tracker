import { fireEvent, screen } from "@testing-library/react-native";

import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

import { FOCUS_LOCK_EVIDENCE, FocusLockEvidence } from "./focus-lock-evidence";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

beforeEach(() => resetExpoRouterMock());

describe("FocusLockEvidence", () => {
  it("lists every verified Qur'an ref as a link under the Why header", async () => {
    await renderWithTheme(<FocusLockEvidence />);

    expect(screen.getByText("Why")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(FOCUS_LOCK_EVIDENCE.length);
  });

  it("opens the reader at the cited ayah", async () => {
    await renderWithTheme(<FocusLockEvidence />);

    await fireEvent.press(
      screen.getByRole("link", {
        name: "Leave trade when the call to Jumu'ah is made — Qur'an 62:9",
      }),
    );

    expect(mockRouter.push).toHaveBeenCalledWith("/quran/62?ayah=9");
  });
});
