import { fireEvent, screen } from "@testing-library/react-native";

import type { AdhkarStep } from "@/components/zikr/adhkar-step-strip";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { AdhkarStepList } from "./adhkar-step-list";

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
  step({ id: "a", title: "Ayat al-Kursi", done: true, count: 1 }),
  step({ id: "b", title: "Tasbih Fatimah", started: true, count: 40, target: 33 }),
  step({ id: "c", title: "Weak narration", optional: true }),
  step({ id: "d", title: "Sayyid al-Istighfar" }),
  step({ id: "e", title: "Optional done", optional: true, done: true }),
];

/** The numbered mark's border style (nearest ancestor that sets one). */
function markBorder(number: string): unknown {
  let node = screen.getByText(number).parent;
  while (node) {
    const style = flattenStyle(node.props.style);
    if (style.borderStyle) return style.borderStyle;
    node = node.parent;
  }
  return undefined;
}

async function renderList(activeIndex = 1) {
  const onSelect = jest.fn();
  await renderWithTheme(
    <AdhkarStepList steps={STEPS} activeIndex={activeIndex} onSelect={onSelect} />,
  );
  return onSelect;
}

describe("AdhkarStepList", () => {
  it("labels each zikr with its status and capped count", async () => {
    await renderList();
    expect(screen.getByLabelText("1. Ayat al-Kursi, Done")).toBeTruthy();
    expect(screen.getByLabelText("2. Tasbih Fatimah, 33/33")).toBeTruthy();
    expect(screen.getByLabelText("3. Weak narration, Optional")).toBeTruthy();
    expect(screen.getByLabelText("4. Sayyid al-Istighfar, Once")).toBeTruthy();
    expect(screen.getByLabelText("5. Optional done, Done")).toBeTruthy();
  });

  it("marks the active row selected and jumps to a tapped zikr", async () => {
    const onSelect = await renderList(1);
    expect(
      screen.getByLabelText("2. Tasbih Fatimah, 33/33").props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      screen.getByLabelText("4. Sayyid al-Istighfar, Once").props.accessibilityState,
    ).toMatchObject({ selected: false });
    await fireEvent.press(screen.getByLabelText("4. Sayyid al-Istighfar, Once"));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("emphasises the active title and mutes finished ones", async () => {
    await renderList(0);
    const active = flattenStyle(screen.getByText("Ayat al-Kursi").props.style);
    const finished = flattenStyle(screen.getByText("Optional done").props.style);
    const open = flattenStyle(screen.getByText("Sayyid al-Istighfar").props.style);
    expect(active.fontWeight).toBe("700");
    expect(finished.fontWeight).toBe("400");
    expect(finished.color).not.toBe(open.color);
    expect(active.color).toBe(open.color);
  });

  it("draws open optional zikr with a dashed mark and numbers unfinished ones", async () => {
    await renderList();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.queryByText("1")).toBeNull();
    expect(markBorder("3")).toBe("dashed");
    expect(markBorder("4")).toBe("solid");
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("still lists every zikr", async () => {
      const onSelect = await renderList();
      await fireEvent.press(screen.getByLabelText("1. Ayat al-Kursi, Done"));
      expect(onSelect).toHaveBeenCalledWith(0);
    });
  });
});
