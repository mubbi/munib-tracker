import { act, fireEvent, screen } from "@testing-library/react-native";
import { lazy } from "react";
import { Text } from "react-native";

import en from "@/i18n/en.json";
import * as registry from "@/lib/settings/registry";
import type { AnySettingDef, SettingControl } from "@/lib/settings/types";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

import { ActionRow, DangerRow } from "./action-row";
import { ChoiceList } from "./choice-list";
import { SegmentedRow } from "./segmented-row";
import { SettingRow } from "./setting-row";
import { SettingsRow, ToggleRow } from "./settings-rows";
import { StepperRow } from "./stepper-row";
import { TimeRow } from "./time-row";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("./settings-rows", () => ({
  SettingsRow: jest.fn(() => null),
  ToggleRow: jest.fn(() => null),
}));
jest.mock("./segmented-row", () => ({ SegmentedRow: jest.fn(() => null) }));
jest.mock("./choice-list", () => ({ ChoiceList: jest.fn(() => null) }));
jest.mock("./stepper-row", () => ({ StepperRow: jest.fn(() => null) }));
jest.mock("./time-row", () => ({ TimeRow: jest.fn(() => null) }));
jest.mock("./action-row", () => ({
  ActionRow: jest.fn(() => null),
  DangerRow: jest.fn(() => null),
}));

const realGetSetting = registry.getSetting;
const fakeDefs = new Map<string, AnySettingDef>();
const mockWrite = jest.fn(async () => undefined);

/** A test-only setting served by the registry (`read` returns `value`). */
function fakeDef(
  control: SettingControl<unknown>,
  value: unknown,
  patch: Partial<AnySettingDef> = {},
): AnySettingDef {
  const def: AnySettingDef = {
    id: `test.${fakeDefs.size}`,
    group: "appearance",
    section: "s",
    titleKey: "common.done",
    subtitleKey: "common.cancel",
    scope: "account",
    control,
    read: () => value,
    write: mockWrite,
    defaultValue: value,
    ...patch,
  };
  fakeDefs.set(def.id, def);
  return def;
}

async function renderRow(def: AnySettingDef) {
  await renderWithTheme(<SettingRow def={def} />);
}

const badgeOf = (props: { accessory?: unknown }) => props.accessory;

beforeEach(() => {
  fakeDefs.clear();
  jest.clearAllMocks();
  resetExpoRouterMock();
  resetToastMock();
  jest
    .spyOn(registry, "getSetting")
    .mockImplementation((id) => fakeDefs.get(id) ?? realGetSetting(id));
});

afterEach(() => jest.restoreAllMocks());

describe("SettingRow › toggle", () => {
  it("renders an on switch with title, subtitle and no device badge for account settings", async () => {
    await renderRow(fakeDef({ kind: "toggle" }, true));

    const props = lastProps(ToggleRow);
    expect(props).toEqual(
      expect.objectContaining({ title: "Done", subtitle: "Cancel", value: true, disabled: false }),
    );
    expect(badgeOf(props)).toBeUndefined();
    await act(async () => props.onValueChange(false));
    expect(mockWrite).toHaveBeenCalledWith(false);
  });

  it("treats any non-true value as off, badges device settings and greys out when disabled", async () => {
    await renderRow(
      fakeDef({ kind: "toggle" }, "yes", {
        scope: "device",
        subtitleKey: undefined,
        enabledWhen: () => false,
      }),
    );

    const props = lastProps(ToggleRow);
    expect(props).toEqual(
      expect.objectContaining({ value: false, subtitle: undefined, disabled: true }),
    );
    expect(badgeOf(props)).toBeTruthy();
  });
});

describe("SettingRow › choice", () => {
  const options = [
    { value: "a", label: "Literal A" },
    { value: "b", labelKey: "common.on", descriptionKey: "common.off" },
    { value: 3 },
  ];

  it("segmented: labels options from literal, key or value", async () => {
    await renderRow(fakeDef({ kind: "choice", options, presentation: "segmented" }, "b"));

    const props = lastProps(SegmentedRow);
    expect(props.options).toEqual([
      { value: "a", label: "Literal A", description: undefined },
      { value: "b", label: "On", description: "Off" },
      { value: 3, label: "3", description: undefined },
    ]);
    expect(props.value).toBe("b");
    await act(async () => props.onChange("a"));
    expect(mockWrite).toHaveBeenCalledWith("a");
  });

  it("list: shows the title and subtitle above an inline radio list", async () => {
    await renderRow(fakeDef({ kind: "choice", options, presentation: "list" }, "a"));

    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
    expect(lastProps(ChoiceList)).toEqual(expect.objectContaining({ value: "a", disabled: false }));
  });

  it("list: omits a missing subtitle", async () => {
    await renderRow(
      fakeDef({ kind: "choice", options, presentation: "list" }, "a", { subtitleKey: undefined }),
    );

    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.queryByText("Cancel")).toBeNull();
  });

  it("sheet: shows the summary and picks from a sheet that closes on choice", async () => {
    await renderRow(
      fakeDef({ kind: "choice", options, presentation: "sheet" }, "a", {
        summary: (v) => `summary:${String(v)}`,
      }),
    );

    expect(lastProps(SettingsRow)).toEqual(
      expect.objectContaining({ title: "Done", value: "summary:a", disabled: false }),
    );
    expect(screen.queryByTestId("sheet")).toBeNull();

    await act(async () => lastProps(SettingsRow).onPress?.());
    expect(screen.getByTestId("sheet")).toBeTruthy();
    await act(async () => lastProps(ChoiceList).onChange("b"));

    expect(mockWrite).toHaveBeenCalledWith("b");
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("sheet: closing without a choice writes nothing", async () => {
    await renderRow(fakeDef({ kind: "choice", options, presentation: "sheet" }, "a"));

    expect(lastProps(SettingsRow).value).toBeUndefined();
    await act(async () => lastProps(SettingsRow).onPress?.());
    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe("SettingRow › stepper / time / link", () => {
  const stepper = {
    kind: "stepper" as const,
    min: 0,
    max: 10,
    step: 2,
    format: (v: number) => `${v} min`,
  };

  it("stepper: passes the bounds and formats through the control", async () => {
    await renderRow(fakeDef(stepper, 4));

    const props = lastProps(StepperRow);
    expect(props).toEqual(expect.objectContaining({ value: 4, min: 0, max: 10, step: 2 }));
    expect(props.format(6)).toBe("6 min");
    await act(async () => props.onChange(8));
    expect(mockWrite).toHaveBeenCalledWith(8);
  });

  it("stepper: a non-numeric value shows as 0", async () => {
    await renderRow(fakeDef(stepper, undefined));
    expect(lastProps(StepperRow).value).toBe(0);
  });

  it.each([
    ["22:15", "22:15"],
    [null, ""],
  ])("time: value %p is passed as %p", async (value, expected) => {
    await renderRow(fakeDef({ kind: "time" }, value));
    expect(lastProps(TimeRow).value).toBe(expected);
  });

  it("link: opens its screen", async () => {
    await renderRow(fakeDef({ kind: "link", href: "/settings/home" }, null));

    await act(async () => lastProps(SettingsRow).onPress?.());
    expect(mockRouter.push).toHaveBeenCalledWith("/settings/home");
  });
});

describe("SettingRow › action", () => {
  it("runs a plain action and toasts its done message", async () => {
    const run = jest.fn(async () => undefined);
    await renderRow(fakeDef({ kind: "action", run, doneKey: "common.on" }, null));

    await act(async () => lastProps(ActionRow).onPress());

    expect(run).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith("On");
  });

  it("falls back to the generic done toast, and toasts a failure", async () => {
    const run = jest.fn(async () => undefined);
    await renderRow(fakeDef({ kind: "action", run }, null));
    await act(async () => lastProps(ActionRow).onPress());
    expect(mockToast.success).toHaveBeenCalledWith("Done");

    run.mockRejectedValueOnce(new Error("nope"));
    await act(async () => lastProps(ActionRow).onPress());
    expect(mockToast.error).toHaveBeenCalledTimes(1);
  });

  it("destructive: confirms with the action label and a trash-free default message", async () => {
    const run = jest.fn(async () => undefined);
    await renderRow(
      fakeDef({ kind: "action", run, destructive: true, actionLabelKey: "common.off" }, null),
    );

    const props = lastProps(DangerRow);
    expect(props).toEqual(
      expect.objectContaining({
        destructive: true,
        actionLabel: "Off",
        confirmMessage: undefined,
        disabled: false,
      }),
    );
    await act(async () => props.onConfirm());
    expect(run).toHaveBeenCalled();
    expect(mockToast.success).toHaveBeenCalledWith("Done");
  });

  it("confirm-only: a non-destructive action with a confirm message", async () => {
    const run = jest.fn(async () => undefined);
    await renderRow(fakeDef({ kind: "action", run, confirmKey: "common.cancel" }, null));

    expect(lastProps(DangerRow)).toEqual(
      expect.objectContaining({
        destructive: false,
        confirmMessage: "Cancel",
        actionLabel: undefined,
      }),
    );
  });
});

describe("SettingRow › custom", () => {
  it("renders the editor with its setting id", async () => {
    const Editor = jest.fn(({ settingId }: { settingId: string }) => (
      <Text>{`editor:${settingId}`}</Text>
    ));
    const def = fakeDef({ kind: "custom", Component: Editor }, null);
    await renderRow(def);

    expect(screen.getByText(`editor:${def.id}`)).toBeTruthy();
  });

  it("shows a skeleton while a lazy editor loads", async () => {
    const Pending = lazy(() => new Promise<never>(() => undefined));
    await renderRow(fakeDef({ kind: "custom", Component: Pending }, null));

    expect(screen.getByRole("progressbar", { name: en.uiFeedback.loading })).toBeTruthy();
  });
});
