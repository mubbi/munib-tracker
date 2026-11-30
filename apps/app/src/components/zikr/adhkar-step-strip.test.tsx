import { fireEvent, screen } from "@testing-library/react-native";

import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { type AdhkarStep, AdhkarStepStrip } from "./adhkar-step-strip";

function step(overrides: Partial<AdhkarStep> = {}): AdhkarStep {
  return {
    id: "s",
    title: "Step",
    done: false,
    started: false,
    optional: false,
    count: 0,
    target: 1,
    ...overrides,
  };
}

const STEPS: AdhkarStep[] = [
  step({ id: "a", title: "Ayat al-Kursi", done: true }),
  step({ id: "b", title: "Tasbih", started: true, count: 3, target: 33 }),
  step({ id: "c", title: "Weak narration", optional: true }),
  step({ id: "d", title: "Istighfar" }),
  step({ id: "e", title: "Optional done", optional: true, done: true }),
];

async function renderStrip(steps: AdhkarStep[], activeIndex: number) {
  const onSelect = jest.fn();
  await renderWithTheme(
    <AdhkarStepStrip steps={steps} activeIndex={activeIndex} onSelect={onSelect} />,
  );
  return onSelect;
}

function stepStyle(label: string) {
  return flattenStyle(screen.getByLabelText(label).props.style);
}

describe("AdhkarStepStrip", () => {
  it("labels every stop with its status and jumps on tap", async () => {
    const onSelect = await renderStrip(STEPS, 3);
    expect(screen.getByLabelText("1. Ayat al-Kursi, Done")).toBeTruthy();
    expect(screen.getByLabelText("2. Tasbih, In progress")).toBeTruthy();
    expect(screen.getByLabelText("3. Weak narration, Optional")).toBeTruthy();
    expect(screen.getByLabelText("5. Optional done, Done")).toBeTruthy();
    const active = screen.getByLabelText("4. Istighfar, Pending");
    expect(active.props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByLabelText("2. Tasbih, In progress"));
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("dashes only open optional stops that are not current", async () => {
    await renderStrip(STEPS, 3);
    expect(stepStyle("3. Weak narration, Optional").borderStyle).toBe("dashed");
    expect(stepStyle("5. Optional done, Done").borderStyle).toBe("solid");
    expect(stepStyle("2. Tasbih, In progress").borderStyle).toBe("solid");
    expect(stepStyle("4. Istighfar, Pending").borderColor).toBe("transparent");
    expect(stepStyle("2. Tasbih, In progress").borderColor).not.toBe("transparent");
    expect(stepStyle("3. Weak narration, Optional").borderColor).not.toBe("transparent");
  });

  it("shows a check for finished stops and a number for the current one", async () => {
    await renderStrip(STEPS, 0);
    // Current + done keeps its number; other done stops get a check instead.
    expect(screen.getByText("1")).toBeTruthy();
    expect(screen.queryByText("5")).toBeNull();
    expect(stepStyle("3. Weak narration, Optional").borderStyle).toBe("dashed");
  });

  it("keeps the current optional stop solid", async () => {
    await renderStrip(STEPS, 2);
    expect(stepStyle("3. Weak narration, Optional").borderStyle).toBe("solid");
    expect(stepStyle("3. Weak narration, Optional").borderColor).toBe("transparent");
    expect(stepStyle("1. Ayat al-Kursi, Done").backgroundColor).not.toBe(
      stepStyle("3. Weak narration, Optional").backgroundColor,
    );
  });
});
