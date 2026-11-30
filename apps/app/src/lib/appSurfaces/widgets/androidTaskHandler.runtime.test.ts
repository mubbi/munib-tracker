import { getLocalDateString } from "@munib-tracker/shared/utils";

import {
  refreshRegisteredAndroidWidgets,
  registerAndroidWidgetTaskHandler,
} from "@/lib/appSurfaces/widgets/androidTaskHandler";
import { WIDGET_MARK_CLICK_ACTIONS } from "@/lib/appSurfaces/widgets/constants";
import {
  clearLocalWidgetMarks,
  recentLocalWidgetMarks,
} from "@/lib/appSurfaces/widgets/localWidgetMarks";
import {
  nativeIsAppLockEnabled,
  nativeSendWidgetMarkBroadcast,
} from "@/lib/external-commands/native-bridge";
import { buildWidgetInfo } from "@/test-support/fixtures/widgets";
import { usePlatform } from "@/test-support/platform";

type TaskHandler = (args: {
  widgetInfo: ReturnType<typeof buildWidgetInfo>;
  renderWidget: jest.Mock;
  widgetAction: string;
  clickAction?: string;
  clickActionData?: Record<string, unknown>;
}) => Promise<void>;

const mockRegisterWidgetTaskHandler = jest.fn();
const mockRequestWidgetUpdate = jest.fn(async (_args: unknown) => undefined);
jest.mock("react-native-android-widget", () => ({
  registerWidgetTaskHandler: (handler: unknown) => mockRegisterWidgetTaskHandler(handler),
  requestWidgetUpdate: (args: unknown) => mockRequestWidgetUpdate(args),
}));

const mockRenderNext = jest.fn(async (info: { width: number }) => `next:${info.width}`);
const mockRenderProgress = jest.fn(async () => "progress");
jest.mock("@/lib/appSurfaces/widgets/registry", () => ({
  APP_WIDGET_REGISTRY: [
    { name: "NextPrayerWidget", render: (info: { width: number }) => mockRenderNext(info) },
    { name: "TodayProgressWidget", render: () => mockRenderProgress() },
  ],
  getAppWidgetByName: (name: string) =>
    name === "NextPrayerWidget"
      ? { name, render: (info: { width: number }) => mockRenderNext(info) }
      : undefined,
}));

jest.mock("@/lib/external-commands/native-bridge", () => ({
  nativeSendWidgetMarkBroadcast: jest.fn(async () => undefined),
  nativeIsAppLockEnabled: jest.fn(async () => false),
}));

const broadcast = nativeSendWidgetMarkBroadcast as jest.Mock;
const appLockFlag = nativeIsAppLockEnabled as jest.Mock;

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

async function registeredHandler(): Promise<TaskHandler> {
  registerAndroidWidgetTaskHandler();
  await flush();
  expect(mockRegisterWidgetTaskHandler).toHaveBeenCalledTimes(1);
  return mockRegisterWidgetTaskHandler.mock.calls[0][0] as TaskHandler;
}

describe("Android widget task handler (widget runtime available)", () => {
  usePlatform({ OS: "android", isTV: false });

  beforeEach(() => {
    jest.clearAllMocks();
    clearLocalWidgetMarks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("ignores deleted widgets", async () => {
    const handler = await registeredHandler();
    const renderWidget = jest.fn();
    await handler({ widgetInfo: buildWidgetInfo(), renderWidget, widgetAction: "WIDGET_DELETED" });
    expect(renderWidget).not.toHaveBeenCalled();
    expect(mockRenderNext).not.toHaveBeenCalled();
  });

  it("renders the widget with its normalized size on update", async () => {
    const handler = await registeredHandler();
    const renderWidget = jest.fn();
    await handler({
      widgetInfo: buildWidgetInfo({ width: 0, height: 0 }),
      renderWidget,
      widgetAction: "WIDGET_UPDATE",
    });
    expect(mockRenderNext).toHaveBeenCalledWith(
      expect.objectContaining({ widgetName: "NextPrayerWidget" }),
    );
    const width = (mockRenderNext.mock.calls[0][0] as { width: number }).width;
    expect(width).toBeGreaterThan(0);
    expect(renderWidget).toHaveBeenCalledWith(`next:${width}`);
  });

  it("does nothing for an unknown widget", async () => {
    const handler = await registeredHandler();
    const renderWidget = jest.fn();
    await handler({
      widgetInfo: buildWidgetInfo({ widgetName: "RetiredWidget" }),
      renderWidget,
      widgetAction: "WIDGET_RESIZED",
    });
    expect(renderWidget).not.toHaveBeenCalled();
  });

  it("re-sends a Mark-current tap and redraws every widget", async () => {
    const handler = await registeredHandler();
    const renderWidget = jest.fn();
    await handler({
      widgetInfo: buildWidgetInfo(),
      renderWidget,
      widgetAction: "WIDGET_CLICK",
      clickAction: WIDGET_MARK_CLICK_ACTIONS.markCurrent,
    });
    const command = { type: "mark-current-obligatory", source: "widget" };
    expect(broadcast).toHaveBeenCalledWith(command);
    expect(recentLocalWidgetMarks()).toEqual([command]);
    expect(
      mockRequestWidgetUpdate.mock.calls.map(
        ([args]) => (args as { widgetName: string }).widgetName,
      ),
    ).toEqual(["NextPrayerWidget", "TodayProgressWidget"]);
    expect(renderWidget).not.toHaveBeenCalled();
  });

  it("re-sends a Mark-prayer tap for today's date", async () => {
    jest.useFakeTimers({ now: new Date(2026, 10, 30, 13, 0), doNotFake: ["setImmediate"] });
    const handler = await registeredHandler();
    await handler({
      widgetInfo: buildWidgetInfo(),
      renderWidget: jest.fn(),
      widgetAction: "WIDGET_CLICK",
      clickAction: WIDGET_MARK_CLICK_ACTIONS.markPrayer,
      clickActionData: { prayerId: "dhuhr" },
    });
    expect(broadcast).toHaveBeenCalledWith({
      type: "mark-prayer",
      prayerId: "dhuhr",
      date: getLocalDateString(new Date(2026, 10, 30, 13, 0)),
      source: "widget",
    });
    expect(mockRequestWidgetUpdate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["no click data", undefined],
    ["a missing prayer id", {}],
    ["an empty prayer id", { prayerId: "" }],
    ["a non-string prayer id", { prayerId: 3 }],
  ])("drops a Mark-prayer tap with %s but still redraws", async (_label, clickActionData) => {
    const handler = await registeredHandler();
    await handler({
      widgetInfo: buildWidgetInfo(),
      renderWidget: jest.fn(),
      widgetAction: "WIDGET_CLICK",
      clickAction: WIDGET_MARK_CLICK_ACTIONS.markPrayer,
      clickActionData,
    });
    expect(broadcast).not.toHaveBeenCalled();
    expect(recentLocalWidgetMarks()).toEqual([]);
    expect(mockRequestWidgetUpdate).toHaveBeenCalledTimes(2);
  });

  it("drops a stale-render Mark tap while App Lock is on, then redraws (MOB-SEC-15)", async () => {
    appLockFlag.mockResolvedValueOnce(true);
    const handler = await registeredHandler();
    await handler({
      widgetInfo: buildWidgetInfo(),
      renderWidget: jest.fn(),
      widgetAction: "WIDGET_CLICK",
      clickAction: WIDGET_MARK_CLICK_ACTIONS.markCurrent,
    });
    expect(broadcast).not.toHaveBeenCalled();
    expect(recentLocalWidgetMarks()).toEqual([]);
    expect(mockRequestWidgetUpdate).toHaveBeenCalledTimes(2);
  });

  it("renders the tapped widget for a non-mark click", async () => {
    const handler = await registeredHandler();
    const renderWidget = jest.fn();
    await handler({
      widgetInfo: buildWidgetInfo(),
      renderWidget,
      widgetAction: "WIDGET_CLICK",
      clickAction: "OPEN_APP",
    });
    expect(broadcast).not.toHaveBeenCalled();
    expect(mockRequestWidgetUpdate).not.toHaveBeenCalled();
    expect(renderWidget).toHaveBeenCalledWith("next:300");
  });

  it("swallows a failing widget update", async () => {
    mockRequestWidgetUpdate.mockRejectedValueOnce(new Error("no widget runtime"));
    await expect(refreshRegisteredAndroidWidgets()).resolves.toBeUndefined();
    expect(mockRequestWidgetUpdate).toHaveBeenCalledTimes(2);
  });
});
