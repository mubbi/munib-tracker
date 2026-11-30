import { fireEvent, screen } from "@testing-library/react-native";

import { SelectField } from "@/components/ui/select-field";
import i18n from "@/i18n";
import { pressableProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const options = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta", description: "Second" },
];

describe("SelectField", () => {
  it("shows the selected label or placeholder", async () => {
    const view = await renderWithTheme(
      <SelectField
        label="Letter"
        options={options}
        value={undefined}
        onChange={() => {}}
        placeholder="Pick one"
      />,
    );
    expect(screen.getByText("Pick one")).toBeTruthy();

    await view.rerender(
      <SelectField label="Letter" options={options} value="b" onChange={() => {}} />,
    );
    expect(screen.getByText("Beta")).toBeTruthy();
  });

  it("opens a sheet and selects", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <SelectField label="Letter" options={options} value="a" onChange={onChange} />,
    );

    await fireEvent.press(screen.getByLabelText(/^Letter, Alpha/));
    await fireEvent.press(screen.getByLabelText("Beta"));

    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("shows an error as an alert", async () => {
    await renderWithTheme(
      <SelectField
        label="Letter"
        options={options}
        value={undefined}
        onChange={() => {}}
        error="Choose a letter"
      />,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Choose a letter")).toBeTruthy();
  });
});

describe("SelectField — interaction details", () => {
  const field = () => screen.getByLabelText(/^Letter, /);
  const borderWidth = () => flattenStyle(field().props.style).borderWidth;

  it("falls back to the default placeholder and closes the sheet from the scrim", async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <SelectField label="Letter" options={options} value={undefined} onChange={onChange} />,
    );
    expect(screen.getByText(i18n.t("uiField.choose"))).toBeTruthy();

    await fireEvent.press(field());
    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ expanded: true }));
    // The scrim sits beside the modal card, so RNTL treats it as hidden from assistive tech.
    await fireEvent.press(
      screen.getByLabelText(i18n.t("common.close"), { includeHiddenElements: true }),
    );
    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses a custom sheet title", async () => {
    await renderWithTheme(
      <SelectField
        label="Letter"
        sheetTitle="Pick a letter"
        options={options}
        value="a"
        onChange={() => {}}
      />,
    );
    await fireEvent.press(field());
    expect(screen.getByText("Pick a letter")).toBeTruthy();
  });

  it("thickens the border while focused", async () => {
    await renderWithTheme(
      <SelectField label="Letter" options={options} value="a" onChange={() => {}} />,
    );
    const resting = borderWidth();
    await fireEvent(field(), "focus");
    expect(borderWidth()).toBeGreaterThan(Number(resting));
    await fireEvent(field(), "blur");
    expect(borderWidth()).toBe(resting);
  });

  it("dims and disables the field", async () => {
    await renderWithTheme(
      <SelectField label="Letter" options={options} value="a" onChange={() => {}} disabled />,
    );
    expect(field().props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    expect(flattenStyle(field().props.style).opacity).toBeLessThan(1);
  });

  it("uses the helper text as the hint (and not while an error shows)", async () => {
    const view = await renderWithTheme(
      <SelectField
        label="Letter"
        options={options}
        value="a"
        onChange={() => {}}
        helperText="Help"
      />,
    );
    expect(field().props.accessibilityHint).toBe("Help");
    await view.rerender(
      <SelectField
        label="Letter"
        options={options}
        value="a"
        onChange={() => {}}
        helperText="Help"
        error="Bad"
      />,
    );
    expect(field().props.accessibilityHint).toBeUndefined();
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it.each([
      ["an error", { error: "Bad" }, true, true],
      ["helper text", { helperText: "Help" }, undefined, true],
      ["no message", {}, undefined, false],
    ])("sets dialog ARIA attributes with %s", async (_label, extra, invalid, described) => {
      await renderWithTheme(
        <SelectField label="Letter" options={options} value="a" onChange={() => {}} {...extra} />,
      );
      const props = pressableProps(field());
      expect(props["aria-haspopup"]).toBe("dialog");
      expect(props["aria-invalid"]).toBe(invalid);
      expect(props.id).toEqual(expect.any(String));
      if (described) expect(props["aria-describedby"]).toEqual(expect.any(String));
      else expect(props["aria-describedby"]).toBeUndefined();
    });
  });
});
