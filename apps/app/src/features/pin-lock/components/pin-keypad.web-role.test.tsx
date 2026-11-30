import { screen } from "@testing-library/react-native";

import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

type KeypadModule = typeof import("@/features/pin-lock/components/pin-keypad");

/**
 * The key role is picked once, when the module loads — so this file loads the
 * keypad only after switching to web (nothing else here imports it).
 */
function loadKeypadOnWeb(): KeypadModule["PinKeypad"] {
  const restore = setPlatform({ OS: "web" });
  try {
    return (require("@/features/pin-lock/components/pin-keypad") as KeypadModule).PinKeypad;
  } finally {
    restore();
  }
}

describe("PinKeypad key role on web", () => {
  it("renders the keys as buttons (react-native-web has no keyboardkey role)", async () => {
    const PinKeypad = loadKeypadOnWeb();
    await renderWithTheme(<PinKeypad onDigit={jest.fn()} onBackspace={jest.fn()} />);
    expect(screen.getByLabelText("Backspace").props.accessibilityRole).toBe("button");
    expect(screen.getByLabelText("5").props.accessibilityRole).toBe("button");
  });
});
