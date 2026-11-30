import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo, Text } from "react-native";

import { ContextMenu, type ContextMenuAction } from "@/components/ui/context-menu";
import i18n from "@/i18n";
import { triggerHaptic } from "@/lib/haptics";
import { deferred } from "@/test-support/async";
import { setPlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

jest.mock("@expo/ui/community/menu", () => {
  const React = require("react");
  const { Pressable, View } = require("react-native");
  return {
    MenuView: (props: {
      children: React.ReactNode;
      actions: { id: string; title: string; attributes: { destructive?: boolean } }[];
      title?: string;
      onPressAction: (e: { nativeEvent: { event: string } }) => void;
    }) =>
      React.createElement(
        View,
        { testID: "menu", accessibilityLabel: props.title },
        props.children,
        props.actions.map((action) =>
          React.createElement(Pressable, {
            key: action.id,
            accessibilityLabel: action.attributes.destructive
              ? `${action.title} (destructive)`
              : action.title,
            onPress: () => props.onPressAction({ nativeEvent: { event: action.id } }),
          }),
        ),
      ),
  };
});

const ACTIONS: ContextMenuAction[] = [
  { id: "share", title: "Share", systemIcon: "square.and.arrow.up" },
  { id: "delete", title: "Delete", destructive: true },
];

const renderMenu = (
  actions = ACTIONS,
  onAction = jest.fn(),
  trigger?: "auto" | "always" | "never",
) =>
  renderWithTheme(
    <ContextMenu actions={actions} onAction={onAction} title="Options" trigger={trigger}>
      <Text>Card</Text>
    </ContextMenu>,
  );

describe("ContextMenu", () => {
  let restorePlatform = () => {};
  afterEach(() => {
    restorePlatform();
    jest.mocked(triggerHaptic).mockClear();
  });

  it("wraps children in a titled native menu on iOS", async () => {
    await renderMenu();

    expect(screen.getByLabelText("Options")).toBeTruthy();
    expect(screen.getByText("Card")).toBeTruthy();
  });

  it("reports the picked action with a selection haptic", async () => {
    const onAction = jest.fn();
    await renderMenu(ACTIONS, onAction);

    await fireEvent.press(screen.getByLabelText("Delete (destructive)"));

    expect(triggerHaptic).toHaveBeenCalledWith("selection");
    expect(onAction).toHaveBeenCalledWith("delete");
  });

  it.each([
    ["no actions", {}, []],
    ["TV", { isTV: true }, ACTIONS],
  ])("renders bare children with %s", async (_case, platform, actions) => {
    restorePlatform = setPlatform(platform);
    await renderMenu(actions);

    expect(screen.queryByTestId("menu")).toBeNull();
    expect(screen.queryByText("Share")).toBeNull();
    expect(screen.getByText("Card")).toBeTruthy();
  });

  it.each([
    ["Android", { OS: "android" as const }],
    ["web", { OS: "web" as const }],
  ])("opens the same actions in a sheet on long-press (%s)", async (_case, platform) => {
    restorePlatform = setPlatform(platform);
    const onAction = jest.fn();
    await renderMenu(ACTIONS, onAction);

    expect(screen.queryByTestId("menu")).toBeNull();
    expect(screen.queryByText("Delete")).toBeNull();

    await fireEvent(screen.getByText("Card"), "longPress");
    expect(screen.getByText("Share")).toBeTruthy();
    expect(screen.getByText("Delete")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Delete"));
    expect(onAction).toHaveBeenCalledWith("delete");
    expect(triggerHaptic).toHaveBeenCalledWith("selection");
  });

  it("opens the sheet from a secondary click on web", async () => {
    restorePlatform = setPlatform({ OS: "web" });
    await renderMenu();

    const preventDefault = jest.fn();
    await fireEvent(screen.getByText("Card"), "contextMenu", { preventDefault });

    expect(preventDefault).toHaveBeenCalled();
    expect(screen.getByLabelText("Share")).toBeTruthy();
  });

  it("opens the sheet from the Menu key on web", async () => {
    restorePlatform = setPlatform({ OS: "web" });
    await renderMenu();

    await fireEvent(screen.getByText("Card"), "keyDown", { key: "ContextMenu" });

    expect(screen.getByLabelText("Share")).toBeTruthy();
  });

  it("offers a visible More-actions button without any gesture when asked", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    const onAction = jest.fn();
    await renderMenu(ACTIONS, onAction, "always");

    await fireEvent.press(screen.getByLabelText("Options"));
    await fireEvent.press(screen.getByLabelText("Share"));

    expect(onAction).toHaveBeenCalledWith("share");
  });

  it("hides the More-actions button by default and when trigger is never", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    await renderMenu(ACTIONS, jest.fn(), "never");

    expect(screen.queryByLabelText("Options")).toBeNull();
  });
});

describe("ContextMenu — sheet details", () => {
  let restorePlatform = () => {};
  afterEach(() => {
    restorePlatform();
    jest.restoreAllMocks();
    jest.mocked(triggerHaptic).mockClear();
  });

  const renderUntitled = (actions = ACTIONS, onAction = jest.fn()) =>
    renderWithTheme(
      <ContextMenu actions={actions} onAction={onAction} trigger="always">
        <Text>Card</Text>
      </ContextMenu>,
    );

  it("defaults the heading to More actions", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    await renderUntitled();
    await fireEvent.press(screen.getByLabelText(i18n.t("common.moreActions")));
    expect(screen.getAllByText(i18n.t("common.moreActions")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Share")).toBeTruthy();
  });

  it("closes the sheet from the scrim without picking an action", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    const onAction = jest.fn();
    await renderMenu(ACTIONS, onAction);
    await fireEvent(screen.getByText("Card"), "longPress");
    expect(screen.getByText("Share")).toBeTruthy();

    // The scrim sits beside the modal card, so RNTL treats it as hidden from assistive tech.
    await fireEvent.press(
      screen.getByLabelText(i18n.t("common.close"), { includeHiddenElements: true }),
    );
    expect(screen.queryByText("Share")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("marks a disabled action and never reports it", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    const onAction = jest.fn();
    await renderMenu([{ id: "pin", title: "Pin", disabled: true }, ...ACTIONS], onAction);
    await fireEvent(screen.getByText("Card"), "longPress");

    const pin = screen.getByLabelText("Pin");
    expect(pin.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    await fireEvent.press(pin);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("shows the More-actions button automatically while a screen reader runs", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(true);
    await renderMenu();
    expect(await screen.findByLabelText("Options")).toBeTruthy();
  });

  it("follows screen-reader changes after mount", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    let listener: (enabled: boolean) => void = () => {};
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, "addEventListener").mockImplementation((_event, handler) => {
      listener = handler as (enabled: boolean) => void;
      return { remove: jest.fn() } as never;
    });
    await renderMenu();
    expect(screen.queryByLabelText("Options")).toBeNull();
    await act(async () => listener(true));
    expect(screen.getByLabelText("Options")).toBeTruthy();
  });

  it("ignores a screen-reader probe that fails", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    jest
      .spyOn(AccessibilityInfo, "isScreenReaderEnabled")
      .mockRejectedValue(new Error("unavailable"));
    await renderMenu();
    await act(async () => {});
    expect(screen.queryByLabelText("Options")).toBeNull();
  });

  it("ignores a screen-reader answer that lands after unmount", async () => {
    restorePlatform = setPlatform({ OS: "android" });
    const probe = deferred<boolean>();
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockReturnValue(probe.promise);
    const remove = jest.fn();
    jest.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({ remove } as never);
    const consoleError = jest.spyOn(console, "error");
    const view = await renderMenu();
    await view.unmount();
    expect(remove).toHaveBeenCalled();

    await act(async () => probe.resolve(true));
    expect(consoleError).not.toHaveBeenCalled();
  });

  describe("web keyboard", () => {
    beforeEach(() => {
      restorePlatform = setPlatform({ OS: "web" });
    });

    it("opens on Shift+F10 read from the native event", async () => {
      await renderMenu();
      await fireEvent(screen.getByText("Card"), "keyDown", {
        nativeEvent: { key: "F10", shiftKey: true },
      });
      expect(screen.getByLabelText("Share")).toBeTruthy();
    });

    it("opens on Shift+F10 and prevents the browser menu", async () => {
      const preventDefault = jest.fn();
      await renderMenu();
      await fireEvent(screen.getByText("Card"), "keyDown", {
        key: "F10",
        shiftKey: true,
        preventDefault,
      });
      expect(preventDefault).toHaveBeenCalled();
      expect(screen.getByLabelText("Share")).toBeTruthy();
    });

    it.each([
      ["F10 without Shift", { key: "F10", shiftKey: false }],
      ["another key", { key: "Enter" }],
      ["an event without a key", {}],
    ])("stays closed on %s", async (_label, event) => {
      await renderMenu();
      await fireEvent(screen.getByText("Card"), "keyDown", event);
      expect(screen.queryByLabelText("Share")).toBeNull();
      expect(triggerHaptic).not.toHaveBeenCalled();
    });
  });
});
