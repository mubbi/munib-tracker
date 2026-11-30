import { fireEvent, screen } from "@testing-library/react-native";

import { JourneyIntentionRow, JourneyMetricRow } from "@/components/learn-mizan/journey-rows";
import type { AppIcon } from "@/lib/names-of-allah-ui";
import { usePlatformSwitch } from "@/test-support/platform";
import { queryHostsByRole } from "@/test-support/queries";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

const ICON: AppIcon = { ios: "star", android: "star", web: "star" };

describe("JourneyIntentionRow", () => {
  const onPlatform = usePlatformSwitch();

  it.each([true, false])("exposes checked=%s and toggles on press", async (checked) => {
    const onToggle = jest.fn();
    await renderWithTheme(
      <JourneyIntentionRow
        icon={ICON}
        title="Pray on time"
        hint="Tick when done"
        checked={checked}
        onToggle={onToggle}
      />,
    );
    const row = screen.getByRole("checkbox", { name: "Pray on time" });
    expect(row.props.accessibilityState).toMatchObject({ checked });
    expect(row.props.accessibilityHint).toBe("Tick when done");
    expect(
      screen.getByTestId(checked ? "journey-intention-checked" : "journey-intention-unchecked"),
    ).toBeTruthy();
    await fireEvent.press(row);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("uses the TV focus height on TV and fills grid cells elsewhere", async () => {
    onPlatform({ isTV: true });
    await renderWithTheme(
      <JourneyIntentionRow
        icon={ICON}
        title="Fast"
        hint="h"
        checked={false}
        onToggle={jest.fn()}
      />,
    );
    const style = flattenStyle(screen.getByRole("checkbox", { name: "Fast" }).props.style);
    expect(style.minHeight).toBeGreaterThan(0);
    expect(style.flexGrow).toBeUndefined();
  });

  it("fills its grid cell off TV", async () => {
    await renderWithTheme(
      <JourneyIntentionRow
        icon={ICON}
        title="Fast"
        hint="h"
        checked={false}
        onToggle={jest.fn()}
      />,
    );
    const style = flattenStyle(screen.getByRole("checkbox", { name: "Fast" }).props.style);
    expect(style.flexGrow).toBe(1);
  });
});

describe("JourneyMetricRow", () => {
  const onPlatform = usePlatformSwitch();

  async function renderMetric(
    props: Partial<{ progress: number | null; tiled: boolean }> = {},
  ): Promise<jest.Mock> {
    const onPress = jest.fn();
    await renderWithTheme(
      <JourneyMetricRow
        icon={ICON}
        label="Salah"
        value="3/5"
        hint="Open the tracker"
        onPress={onPress}
        tiled={false}
        {...props}
      />,
    );
    return onPress;
  }

  it("announces label and value and navigates on press", async () => {
    const onPress = await renderMetric();
    const row = screen.getByRole("button", { name: "Salah. 3/5" });
    expect(row.props.accessibilityHint).toBe("Open the tracker");
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([
    [undefined, false],
    [null, false],
    [0, false],
    [0.6, true],
  ])("progress %p shows a bar: %p", async (progress, shown) => {
    await renderMetric({ progress });
    expect(queryHostsByRole("progressbar")).toHaveLength(shown ? 1 : 0);
  });

  it("uses tile chrome without the hairline when tiled", async () => {
    await renderMetric({ tiled: true });
    const style = flattenStyle(screen.getByRole("button", { name: "Salah. 3/5" }).props.style);
    expect(style.borderTopWidth).toBe(0);
    expect(style.flexGrow).toBe(1);
  });

  it("keeps the hairline separator when not tiled", async () => {
    await renderMetric();
    const style = flattenStyle(screen.getByRole("button", { name: "Salah. 3/5" }).props.style);
    expect(style.borderTopWidth).toBeGreaterThan(0);
  });

  it("insets the row for the TV focus ring", async () => {
    onPlatform({ isTV: true });
    await renderMetric();
    const style = flattenStyle(screen.getByRole("button", { name: "Salah. 3/5" }).props.style);
    expect(style.minHeight).toBeGreaterThan(0);
    expect(style.paddingHorizontal).toBeGreaterThan(0);
  });
});
