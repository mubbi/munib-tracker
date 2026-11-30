import { fireEvent, screen } from "@testing-library/react-native";

import { VaultStateNotice } from "@/components/self-review/vault-state-notice";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/vault", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    VaultUnlockSheet: ({ visible, onClose }: { visible: boolean; onClose: () => void }) =>
      visible ? (
        <View testID="unlock-sheet">
          <Text>unlock-sheet</Text>
          <Pressable testID="unlock-sheet-close" accessibilityRole="button" onPress={onClose} />
        </View>
      ) : null,
  };
});

const TITLE = "Your private journals are locked on this device";

describe("VaultStateNotice", () => {
  it.each(["idle", "loading", "ready"] as const)("renders nothing while %s", async (status) => {
    await renderWithTheme(<VaultStateNotice status={status} error={null} />);
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("explains a locked vault and opens / closes the unlock sheet", async () => {
    await renderWithTheme(<VaultStateNotice status="locked" error={null} />);

    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText(/They were encrypted on another device/)).toBeTruthy();
    expect(screen.queryByTestId("unlock-sheet")).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Unlock" }));
    expect(screen.getByTestId("unlock-sheet")).toBeTruthy();

    await fireEvent.press(screen.getByTestId("unlock-sheet-close"));
    expect(screen.queryByTestId("unlock-sheet")).toBeNull();
  });

  it("shows the specific error message without an Unlock button", async () => {
    await renderWithTheme(<VaultStateNotice status="error" error="vault-corrupt" />);

    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText("This data looks damaged and couldn't be opened.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
  });

  it("falls back to the unavailable message when the error code is missing", async () => {
    await renderWithTheme(<VaultStateNotice status="error" error={null} />);
    expect(
      screen.getByText("Secure storage isn't available on this device right now."),
    ).toBeTruthy();
  });
});
