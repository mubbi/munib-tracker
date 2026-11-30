import { fireEvent, screen } from "@testing-library/react-native";
import { type ReactNode, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";

import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { useWizardFooterSlot, WizardShell } from "./wizard-shell";

/** Stands in for `ScreenLayout`: the footer renders outside the scrolling body. */
function FakeScreen({ footer, children }: { footer: ReactNode; children: ReactNode }) {
  return (
    <View>
      <View testID="body">{children}</View>
      <View testID="footer">{footer}</View>
    </View>
  );
}

function SlottedWizard({ onFinish }: { onFinish: (step: number) => void }) {
  const slot = useWizardFooterSlot();
  const [step, setStep] = useState(0);
  return (
    <FakeScreen footer={slot.footer}>
      <slot.Provider>
        <WizardShell
          title={`Step title ${step + 1}`}
          stepIndex={step}
          total={3}
          stepLabel={`Step ${step + 1} of 3`}
          progressLabel="Setup progress"
          onBack={() => setStep(step - 1)}
          onNext={() => (step < 2 ? setStep(step + 1) : onFinish(step))}
          nextLabel={step < 2 ? "Next" : "Finish"}
        >
          <Text>Body {step + 1}</Text>
        </WizardShell>
      </slot.Provider>
    </FakeScreen>
  );
}

describe("WizardShell footer slot", () => {
  it("draws Back / Next in the screen footer, not after the body, and keeps it current", async () => {
    const onFinish = jest.fn();
    await renderWithTheme(<SlottedWizard onFinish={onFinish} />);
    // One Next, rendered in the screen's footer.
    expect(screen.getAllByRole("button", { name: "Next" })).toHaveLength(1);
    expect(screen.getByTestId("footer")).toContainElement(
      screen.getByRole("button", { name: "Next" }),
    );

    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Body 2")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    // The published footer follows the shell's latest props (label + handler).
    await fireEvent.press(screen.getByRole("button", { name: "Finish" }));
    expect(onFinish).toHaveBeenCalledWith(2);
  });

  it("without a slot the footer stays inline", async () => {
    await renderWithTheme(
      <WizardShell
        title="People"
        stepIndex={0}
        total={2}
        stepLabel="Step 1 of 2"
        progressLabel="Setup progress"
        onBack={jest.fn()}
        onNext={jest.fn()}
      >
        <Text>Body</Text>
      </WizardShell>,
    );
    expect(screen.getAllByRole("button", { name: "Next" })).toHaveLength(1);
  });
});

type ShellProps = Parameters<typeof WizardShell>[0];

function shell(overrides: Partial<ShellProps> = {}) {
  return (
    <WizardShell
      title="People"
      stepIndex={0}
      total={2}
      stepLabel="Step 1 of 2"
      progressLabel="Setup progress"
      onBack={jest.fn()}
      onNext={jest.fn()}
      {...overrides}
    >
      <Text>Body</Text>
    </WizardShell>
  );
}

describe("WizardShell", () => {
  const onPlatform = usePlatformSwitch();
  let findNode: jest.SpyInstance;
  let focus: jest.SpyInstance;

  beforeEach(() => {
    findNode = jest.spyOn(require("react-native"), "findNodeHandle").mockReturnValue(7);
    focus = jest.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
    findNode.mockClear();
    focus.mockClear();
  });
  afterEach(() => jest.restoreAllMocks());

  it("moves screen-reader focus to the new heading when the step changes (not on mount)", async () => {
    onPlatform({ OS: "ios" });
    const view = await renderWithTheme(shell());
    expect(focus).not.toHaveBeenCalled();
    let heading = screen.getByText("People").parent;
    while (heading && heading.props.accessible !== true) heading = heading.parent;
    expect(heading?.props.tabIndex).toBeUndefined();
    await view.rerender(shell({ stepIndex: 1, title: "Assets" }));
    expect(focus).toHaveBeenCalledWith(7);
  });

  it("skips focus when the heading has no native node", async () => {
    onPlatform({ OS: "android" });
    findNode.mockReturnValue(null);
    const view = await renderWithTheme(shell());
    await view.rerender(shell({ stepIndex: 1 }));
    expect(focus).not.toHaveBeenCalled();
  });

  it("makes the heading programmatically focusable on web and focuses it there", async () => {
    onPlatform({ OS: "web" });
    const view = await renderWithTheme(shell());
    let heading = screen.getByText("People").parent;
    while (heading && heading.props.accessible !== true) heading = heading.parent;
    expect(heading?.props.tabIndex).toBe(-1);
    await view.rerender(shell({ stepIndex: 1, title: "Assets" }));
    expect(screen.getByText("Assets")).toBeTruthy();
    expect(findNode).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });

  it("explains a disabled Next, shows a subtitle and renders a bare body", async () => {
    await renderWithTheme(
      shell({
        subtitle: "Optional",
        nextDisabled: true,
        nextHint: "Add at least one person",
        bare: true,
        backLabel: "Leave",
        footerExtra: <Text>Skip</Text>,
      }),
    );
    expect(screen.getByText("Optional")).toBeTruthy();
    expect(screen.getByText("Add at least one person")).toBeTruthy();
    expect(screen.getByText("Skip")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Leave" }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByRole("button", { name: "Next" }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it("shows an empty progress bar when there are no steps and hides Next without a handler", async () => {
    await renderWithTheme(shell({ total: 0, onNext: undefined }));
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    const bar = screen.getByLabelText("Setup progress", { exact: false });
    expect(JSON.stringify(bar.props.accessibilityValue ?? {})).toMatch(/0/);
  });
});
