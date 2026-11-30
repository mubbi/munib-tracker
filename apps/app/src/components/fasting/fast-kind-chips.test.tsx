import { fireEvent, screen } from "@testing-library/react-native";

import { FOLLOWABLE_FAST_KINDS } from "@/lib/voluntary-fasting/prefs";
import { renderWithTheme } from "@/test-support/render";

import { FastKindChips } from "./fast-kind-chips";

describe("FastKindChips", () => {
  it("renders one switch per followable kind, checked for the followed ones", async () => {
    await renderWithTheme(<FastKindChips value={["monday", "ashura"]} onToggle={jest.fn()} />);
    expect(screen.getAllByRole("switch")).toHaveLength(FOLLOWABLE_FAST_KINDS.length);
    expect(screen.getByRole("switch", { name: "Monday" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Ashura (10 Muharram)" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Thursday" })).not.toBeChecked();
    // Dawud has its own toggle and "other" is always shown — neither is a chip.
    expect(screen.queryByRole("switch", { name: "Fast of Dawud" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Voluntary fast" })).toBeNull();
  });

  it("toggles the pressed kind", async () => {
    const onToggle = jest.fn();
    await renderWithTheme(<FastKindChips value={["monday"]} onToggle={onToggle} />);
    await fireEvent.press(screen.getByRole("switch", { name: "Thursday" }));
    expect(onToggle).toHaveBeenCalledWith("thursday");
    await fireEvent.press(screen.getByRole("switch", { name: "Monday" }));
    expect(onToggle).toHaveBeenLastCalledWith("monday");
  });

  it.each([
    [true, "none"],
    [false, "auto"],
  ] as const)(
    "disabled=%s: announces the state and sets pointerEvents=%s",
    async (disabled, pe) => {
      await renderWithTheme(<FastKindChips value={[]} onToggle={jest.fn()} disabled={disabled} />);
      const chip = screen.getByRole("switch", { name: "Monday" });
      if (disabled) expect(chip).toBeDisabled();
      else expect(chip).toBeEnabled();
      const blockers = screen.container.queryAll((node) => node.props.pointerEvents === pe);
      expect(blockers.length).toBeGreaterThan(0);
    },
  );
});
