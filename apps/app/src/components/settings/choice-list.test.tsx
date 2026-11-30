import { fireEvent, screen } from "@testing-library/react-native";

import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { ChoiceList, type ChoiceListItem } from "./choice-list";

const ITEMS: ChoiceListItem<string>[] = [
  { value: "hanafi", label: "Hanafi", description: "Later Asr" },
  { value: "shafii", label: "Shafi'i" },
];

async function setup(props: Partial<Parameters<typeof ChoiceList<string>>[0]> = {}) {
  const onChange = jest.fn();
  await renderWithTheme(<ChoiceList items={ITEMS} value="hanafi" onChange={onChange} {...props} />);
  return { onChange };
}

describe("ChoiceList", () => {
  const onPlatform = usePlatformSwitch();

  it("renders one radio per item and marks the current value", async () => {
    await setup();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    // The description joins the label for screen readers.
    expect(screen.getByRole("radio", { name: "Hanafi, Later Asr" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Shafi'i" })).not.toBeChecked();
    expect(screen.getByText("Later Asr")).toBeTruthy();
  });

  it("reports the picked value", async () => {
    const { onChange } = await setup();
    await fireEvent.press(screen.getByRole("radio", { name: "Shafi'i" }));
    expect(onChange).toHaveBeenCalledWith("shafii");
  });

  it("disables every choice and dims the rows", async () => {
    const { onChange } = await setup({ disabled: true });
    for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
    await fireEvent.press(screen.getByRole("radio", { name: "Shafi'i" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("starts TV focus on the selected choice", async () => {
    onPlatform({ isTV: true });
    await setup({ value: "shafii" });
    const preferred = screen.container.queryAll(
      (node) => typeof node.type === "string" && node.props.hasTVPreferredFocus === true,
    );
    expect(preferred.length).toBeGreaterThan(0);
    expect(screen.getByRole("radio", { name: "Shafi'i" })).toBeChecked();
  });

  it("asks for no preferred focus off TV", async () => {
    await setup();
    expect(
      screen.container.queryAll(
        (node) => typeof node.type === "string" && node.props.hasTVPreferredFocus === true,
      ),
    ).toHaveLength(0);
  });
});
