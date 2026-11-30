import { fireEvent, screen } from "@testing-library/react-native";
import { ReaderChromeButtons } from "@/components/quran/surah-reader/reader-chrome-buttons";
import { renderWithTheme } from "@/test-support/render";

type Props = Parameters<typeof ReaderChromeButtons>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    showBackToTop: true,
    onBackToTop: jest.fn(),
    fullscreen: { supported: true, active: false, toggle: jest.fn() },
    ...overrides,
  };
  await renderWithTheme(<ReaderChromeButtons {...props} />);
  return props;
}

describe("ReaderChromeButtons", () => {
  it("scrolls back to the top", async () => {
    const props = await setup();
    await fireEvent.press(screen.getByRole("button", { name: "Back to top" }));
    expect(props.onBackToTop).toHaveBeenCalledTimes(1);
  });

  it("hides back-to-top until the reader has scrolled", async () => {
    await setup({ showBackToTop: false });
    expect(screen.queryByRole("button", { name: "Back to top" })).toBeNull();
  });

  it("enters fullscreen from the inactive state", async () => {
    const toggle = jest.fn();
    await setup({ fullscreen: { supported: true, active: false, toggle } });
    const button = screen.getByRole("button", { name: "Enter fullscreen" });
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
    await fireEvent.press(button);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("shows the selected exit control while fullscreen", async () => {
    const toggle = jest.fn();
    await setup({ fullscreen: { supported: true, active: true, toggle } });
    const button = screen.getByRole("button", { name: "Exit fullscreen" });
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByText("Exit fullscreen")).toBeTruthy();
    await fireEvent.press(button);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("omits the fullscreen toggle where unsupported", async () => {
    await setup({ fullscreen: { supported: false, active: false, toggle: jest.fn() } });
    expect(screen.queryByRole("button", { name: /fullscreen/i })).toBeNull();
  });
});
