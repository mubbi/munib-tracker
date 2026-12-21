import { fireEvent, screen } from "@testing-library/react-native";
import { Text } from "react-native";

import { ZikrListEditor, type ZikrListEditorEntry } from "@/components/zikr/zikr-list-editor";
import i18n from "@/i18n";
import { usePlatform } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const t = i18n.t.bind(i18n);

const entry = (overrides: Partial<ZikrListEditorEntry> = {}): ZikrListEditorEntry => ({
  id: "z-1",
  title: "Ayat al-Kursi",
  target: 1,
  ...overrides,
});

const ENTRIES = [
  entry({ id: "a", title: "First", target: 3, native: true }),
  entry({ id: "b", title: "Second", target: 1, tag: "My zikr", canDuplicate: true }),
  entry({ id: "c", title: "Third", target: 7, native: true, hidden: true }),
];

const handlers = () => ({
  onMove: jest.fn(),
  onTargetChange: jest.fn(),
  onToggleHidden: jest.fn(),
  onRemove: jest.fn(),
  onDuplicate: jest.fn(),
  onAdd: jest.fn(),
  onReset: jest.fn(),
});

async function renderEditor(
  entries: ZikrListEditorEntry[] = ENTRIES,
  overrides: Partial<ReturnType<typeof handlers>> = {},
) {
  const props = { ...handlers(), ...overrides };
  await renderWithTheme(<ZikrListEditor entries={entries} {...props} />);
  return props;
}

const button = (key: string, title: string) =>
  screen.getByRole("button", { name: t(`zikrLists.${key}`, { title }) });

describe("ZikrListEditor", () => {
  it("renders the header slot and edit hint", async () => {
    await renderWithTheme(
      <ZikrListEditor entries={ENTRIES} {...handlers()} header={<Text>List header</Text>} />,
    );
    expect(screen.getByText("List header")).toBeTruthy();
    expect(screen.getByText(t("zikrLists.editHint"))).toBeTruthy();
  });

  it("shows an empty state for a list with no adhkar", async () => {
    await renderEditor([]);
    expect(screen.getByText(t("zikrLists.emptyListTitle"))).toBeTruthy();
    expect(screen.getByText(t("zikrLists.emptyListDesc"))).toBeTruthy();
  });

  it("adds adhkar and resets the list from the toolbar", async () => {
    const props = await renderEditor();
    await fireEvent.press(screen.getByRole("button", { name: t("zikrLists.addAdhkar") }));
    await fireEvent.press(screen.getByRole("button", { name: t("zikrLists.resetList") }));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    expect(props.onReset).toHaveBeenCalledTimes(1);
  });

  it("offers no reset when nothing changed", async () => {
    await renderEditor(ENTRIES, { onReset: undefined });
    expect(screen.queryByRole("button", { name: t("zikrLists.resetList") })).toBeNull();
  });

  it("moves rows up and down, with the ends disabled", async () => {
    const props = await renderEditor();
    expect(button("moveUpLabel", "First")).toBeDisabled();
    expect(button("moveDownLabel", "Third")).toBeDisabled();

    await fireEvent.press(button("moveDownLabel", "First"));
    await fireEvent.press(button("moveUpLabel", "Second"));
    expect(props.onMove.mock.calls).toEqual([
      ["a", 1],
      ["b", -1],
    ]);
  });

  it("changes a zikr's daily target", async () => {
    const props = await renderEditor();
    const label = t("zikrLists.targetLabel", { title: "First" });
    expect(screen.getByLabelText(`${label}, ×3`)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText(t("common.increase", { label })));
    expect(props.onTargetChange).toHaveBeenCalledWith("a", 4);
  });

  it("dims a hidden built-in zikr: tagged, no target, offers show", async () => {
    const props = await renderEditor();
    expect(screen.getByText(t("zikrLists.hiddenTag"))).toBeTruthy();
    expect(
      screen.queryByLabelText(t("zikrLists.targetLabel", { title: "Third" }), { exact: false }),
    ).toBeNull();

    await fireEvent.press(button("showLabel", "Third"));
    await fireEvent.press(button("hideLabel", "First"));
    expect(props.onToggleHidden.mock.calls).toEqual([["c"], ["a"]]);
  });

  it("removes and duplicates an added zikr, showing its tag", async () => {
    const props = await renderEditor();
    expect(screen.getByText("My zikr")).toBeTruthy();
    await fireEvent.press(button("removeLabel", "Second"));
    await fireEvent.press(button("duplicateLabel", "Second"));
    expect(props.onRemove).toHaveBeenCalledWith("b");
    expect(props.onDuplicate).toHaveBeenCalledWith("b");
  });

  it("never offers remove on a built-in zikr", async () => {
    await renderEditor();
    expect(
      screen.queryByRole("button", { name: t("zikrLists.removeLabel", { title: "First" }) }),
    ).toBeNull();
  });

  it("omits actions whose handler is not provided", async () => {
    await renderEditor(ENTRIES, {
      onToggleHidden: undefined,
      onRemove: undefined,
      onDuplicate: undefined,
    });
    for (const key of ["hideLabel", "removeLabel", "duplicateLabel"]) {
      expect(
        screen.queryByRole("button", { name: t(`zikrLists.${key}`, { title: "Second" }) }),
      ).toBeNull();
    }
    expect(
      screen.queryByRole("button", { name: t("zikrLists.hideLabel", { title: "First" }) }),
    ).toBeNull();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("keeps every row action reachable", async () => {
      const props = await renderEditor();
      await fireEvent.press(button("hideLabel", "First"));
      await fireEvent.press(button("removeLabel", "Second"));
      await fireEvent.press(button("duplicateLabel", "Second"));
      expect(props.onToggleHidden).toHaveBeenCalledWith("a");
      expect(props.onRemove).toHaveBeenCalledWith("b");
      expect(props.onDuplicate).toHaveBeenCalledWith("b");
    });
  });
});
