import { fireEvent, screen } from "@testing-library/react-native";
import { RootLetterPicker } from "@/components/quran/roots/root-letter-picker";
import { ROOT_ALPHABET, rootLetters, rootToArabic } from "@/lib/quran-morphology/buckwalter";
import { ancestorProps } from "@/test-support/fiber";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

type Props = Parameters<typeof RootLetterPicker>[0];

async function setup(overrides: Partial<Props> = {}) {
  const props: Props = {
    visible: true,
    value: "",
    onChange: jest.fn(),
    onDone: jest.fn(),
    onClose: jest.fn(),
    ...overrides,
  };
  await renderWithTheme(<RootLetterPicker {...props} />);
  return props;
}

const letterKey = (bw: string) => screen.getByRole("button", { name: rootLetters(bw)[0] });
const isDisabled = (name: string) =>
  screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;

describe("RootLetterPicker", () => {
  const onPlatform = usePlatformSwitch();

  it("shows every root letter and an empty preview", async () => {
    await setup();
    expect(screen.getByText("Pick the root letters")).toBeTruthy();
    expect(screen.getByLabelText("Selected letters: —")).toBeTruthy();
    for (const bw of ROOT_ALPHABET) expect(letterKey(bw)).toBeTruthy();
    expect(isDisabled("Delete")).toBe(true);
    expect(isDisabled("Clear")).toBe(true);
    expect(isDisabled("Search")).toBe(true);
  });

  it("appends a tapped letter to the root", async () => {
    const props = await setup({ value: "r" });
    await fireEvent.press(letterKey("H"));
    expect(props.onChange).toHaveBeenCalledWith("rH");
    expect(screen.getByLabelText(`Selected letters: ${rootToArabic("r")}`)).toBeTruthy();
    // One letter can't be searched yet.
    expect(isDisabled("Search")).toBe(true);
  });

  it("deletes, clears and searches a partial root", async () => {
    const props = await setup({ value: "rHm" });
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    expect(props.onChange).toHaveBeenLastCalledWith("rH");
    await fireEvent.press(screen.getByRole("button", { name: "Clear" }));
    expect(props.onChange).toHaveBeenLastCalledWith("");
    await fireEvent.press(screen.getByRole("button", { name: "Search" }));
    expect(props.onDone).toHaveBeenCalledTimes(1);
  });

  it("disables the letter keys once four letters are picked", async () => {
    await setup({ value: "zlzl" });
    expect(letterKey("b").props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
  });

  it("closes from the sheet", async () => {
    const props = await setup();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("renders nothing while hidden", async () => {
    await setup({ visible: false });
    expect(screen.queryByText("Pick the root letters")).toBeNull();
  });

  it("puts TV focus on the first letter", async () => {
    onPlatform({ isTV: true });
    await setup();
    const focusOf = (bw: string) =>
      ancestorProps(letterKey(bw), (props) => "hasTVPreferredFocus" in props).hasTVPreferredFocus;
    expect(focusOf(ROOT_ALPHABET[0] ?? "")).toBe(true);
    expect(focusOf(ROOT_ALPHABET[1] ?? "")).toBe(false);
  });
});
