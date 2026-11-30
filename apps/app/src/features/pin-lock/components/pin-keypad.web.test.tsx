import { PinKeypad } from "@/features/pin-lock/components/pin-keypad";
import {
  pressWebKey,
  resetWebKeyHandlerMock,
  webKeyHandlerState,
} from "@/test-support/mocks/web-key-handler";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/hooks/use-web-key-handler",
  () => require("@/test-support/mocks/web-key-handler").webKeyHandlerMock,
);

async function renderKeypad(props: { disabled?: boolean; loading?: boolean } = {}) {
  const onDigit = jest.fn();
  const onBackspace = jest.fn();
  const view = await renderWithTheme(
    <PinKeypad onDigit={onDigit} onBackspace={onBackspace} {...props} />,
  );
  return { onDigit, onBackspace, ...view };
}

describe("PinKeypad keyboard entry on web", () => {
  usePlatform({ OS: "web" });
  beforeEach(resetWebKeyHandlerMock);

  it("types digits from the keyboard (top row and numpad send the same key)", async () => {
    const { onDigit } = await renderKeypad();
    for (const key of "135790") expect(await pressWebKey(key)).toBe(true);
    expect(onDigit.mock.calls.map(([d]) => d).join("")).toBe("135790");
  });

  it("deletes with Backspace", async () => {
    const { onBackspace } = await renderKeypad();
    expect(await pressWebKey("Backspace")).toBe(true);
    expect(onBackspace).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys (Tab keeps moving focus)", async () => {
    const { onDigit, onBackspace } = await renderKeypad();
    for (const key of ["Tab", "a", "Enter", "Escape"]) {
      expect(await pressWebKey(key)).toBeUndefined();
    }
    expect(onDigit).not.toHaveBeenCalled();
    expect(onBackspace).not.toHaveBeenCalled();
  });

  it("stops listening while disabled or verifying", async () => {
    await renderKeypad({ disabled: true });
    expect(webKeyHandlerState.enabled).toBe(false);
    await renderKeypad({ loading: true });
    expect(webKeyHandlerState.enabled).toBe(false);
  });

  it("gives the keyboard only to the newest keypad (one PIN field at a time)", async () => {
    const first = await renderKeypad();
    const firstHandler = webKeyHandlerState.handler;
    const second = await renderKeypad();

    expect(firstHandler?.({ key: "1" })).toBeUndefined();
    expect(await pressWebKey("2")).toBe(true);
    expect(first.onDigit).not.toHaveBeenCalled();
    expect(second.onDigit).toHaveBeenCalledWith("2");
  });
});
