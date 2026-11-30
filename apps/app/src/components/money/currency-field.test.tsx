import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { CurrencyField } from "@/components/money/currency-field";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/zakat/currency-picker-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    CurrencyPickerSheet: ({
      visible,
      selectedCode,
      onSelect,
      onClose,
    }: {
      visible: boolean;
      selectedCode: string;
      onSelect: (code: string) => void;
      onClose: () => void;
    }) =>
      visible ? (
        <View>
          <Text>{`picker ${selectedCode}`}</Text>
          <Pressable onPress={() => onSelect("EUR")}>
            <Text>pick EUR</Text>
          </Pressable>
          <Pressable onPress={onClose}>
            <Text>close picker</Text>
          </Pressable>
        </View>
      ) : null,
  };
});

async function setup(props: Partial<ComponentProps<typeof CurrencyField>> = {}) {
  const onChange = jest.fn();
  await renderWithTheme(
    <CurrencyField label="Currency" value="USD" onChange={onChange} {...props} />,
  );
  return { onChange, field: () => screen.getByLabelText("Currency, USD") };
}

describe("CurrencyField", () => {
  const onPlatform = usePlatformSwitch();

  it("opens the picker, reports the chosen code and closes", async () => {
    const { onChange, field } = await setup();
    expect(field().props.accessibilityHint).toBe("Choose");
    expect(field().props.accessibilityState).toEqual({ disabled: false, expanded: false });
    await fireEvent.press(field());
    expect(screen.getByText("picker USD")).toBeTruthy();
    expect(field().props.accessibilityState).toEqual({ disabled: false, expanded: true });
    await fireEvent.press(screen.getByText("pick EUR"));
    expect(onChange).toHaveBeenCalledWith("EUR");
    expect(screen.queryByText("picker USD")).toBeNull();
  });

  it("closes the picker without a change", async () => {
    const { onChange, field } = await setup();
    await fireEvent.press(field());
    await fireEvent.press(screen.getByText("close picker"));
    expect(screen.queryByText("picker USD")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the helper text as the hint and reports disabled", async () => {
    const { field } = await setup({ helperText: "Used for every amount", disabled: true });
    expect(field().props.accessibilityHint).toBe("Used for every amount");
    expect(field().props.accessibilityState).toEqual({ disabled: true, expanded: false });
  });

  it("highlights the row while focused", async () => {
    const { field } = await setup();
    const idle = flattenStyle(field().props.style).borderColor;
    await fireEvent(field(), "focus");
    expect(flattenStyle(field().props.style).borderColor).not.toBe(idle);
    await fireEvent(field(), "blur");
    expect(flattenStyle(field().props.style).borderColor).toBe(idle);
  });

  it("links the row to its label as a dialog trigger on web", async () => {
    onPlatform({ OS: "web" });
    const { field } = await setup();
    expect(field().props["aria-haspopup"]).toBe("dialog");
    expect(typeof field().props.id).toBe("string");
  });
});
