import { SUNNAH_HABITS } from "@munib-tracker/shared/content/sunnah-habits";
import { SUNNAH_HABITS_MAX_SELECTED, type SunnahHabitsState } from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { OrderedListEditor } from "@/components/settings/ordered-list-editor";
import { TvLayout } from "@/constants/tv-layout";
import i18n from "@/i18n";
import en from "@/i18n/en.json";
import { ancestorProps } from "@/test-support/fiber";
import { buildSunnahHabitsState } from "@/test-support/fixtures/seasonal";
import { lastProps } from "@/test-support/mock-calls";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

import { ManageHabitsSheet } from "./manage-habits-sheet";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/settings/ordered-list-editor", () => ({
  OrderedListEditor: jest.fn(() => null),
}));

const mockActions = {
  add: jest.fn(async (_id: string) => undefined),
  reorder: jest.fn(async (_ids: readonly string[]) => undefined),
  addCustom: jest.fn(async (_title: string) => undefined),
};
jest.mock("@/stores/sunnah-habits-store", () => ({
  useSunnahHabitsActions: () => mockActions,
}));

const H = en.sunnahHabits;
const title = (id: string) => i18n.t(`sunnahHabits.items.${id}.title`);
const ALL_IDS = SUNNAH_HABITS.map((habit) => habit.id);

async function setup(overrides: Partial<SunnahHabitsState> = {}) {
  const onClose = jest.fn();
  const onRemove = jest.fn();
  await renderWithTheme(
    <ManageHabitsSheet
      visible
      onClose={onClose}
      state={buildSunnahHabitsState(overrides)}
      onRemove={onRemove}
    />,
  );
  return { onClose, onRemove };
}

const editor = () => lastProps(OrderedListEditor);
const customField = () => screen.getByLabelText(H.customLabel);
const customAdd = () => screen.getByRole("button", { name: H.customAdd });

beforeEach(() => jest.clearAllMocks());

describe("ManageHabitsSheet", () => {
  const onPlatform = usePlatformSwitch();

  it("hints at choosing habits while the list is empty", async () => {
    await setup();
    expect(screen.getByText(`My habits (0/${SUNNAH_HABITS_MAX_SELECTED})`)).toBeTruthy();
    expect(screen.getByText(H.emptyHint)).toBeTruthy();
    expect(OrderedListEditor).not.toHaveBeenCalled();
  });

  it("lists the user's habits in the ordered editor, labelling unknown ids by id", async () => {
    await setup({
      selected: ["miswak", "custom:walk", "custom:gone"],
      custom: [{ id: "custom:walk", title: "Evening walk" }],
    });
    const props = editor();
    expect(props.order).toEqual(["miswak", "custom:walk", "custom:gone"]);
    expect(props.removable).toBe(true);
    expect(props.labelFor("miswak")).toBe(title("miswak"));
    expect(props.labelFor("custom:walk")).toBe("Evening walk");
    expect(props.labelFor("custom:gone")).toBe("custom:gone");
    expect(props.iconFor?.("miswak").icon).toBeTruthy();
  });

  it("hands a single removal to the caller (for Undo) instead of saving it", async () => {
    const { onRemove } = await setup({ selected: ["miswak", "smile"] });
    await act(async () => editor().onChange(["smile"]));
    expect(onRemove).toHaveBeenCalledWith("miswak", title("miswak"));
    expect(mockActions.reorder).not.toHaveBeenCalled();
  });

  it("saves a new order", async () => {
    const { onRemove } = await setup({ selected: ["miswak", "smile"] });
    await act(async () => editor().onChange(["smile", "miswak"]));
    expect(mockActions.reorder).toHaveBeenCalledWith(["smile", "miswak"]);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("saves a change that drops more than one habit as a plain reorder", async () => {
    const { onRemove } = await setup({ selected: ["miswak", "smile", "spread_salam"] });
    await act(async () => editor().onChange(["spread_salam"]));
    expect(mockActions.reorder).toHaveBeenCalledWith(["spread_salam"]);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("adds a catalog habit from its + button", async () => {
    await setup({ selected: ["miswak"] });
    expect(screen.getByText(H.addMore)).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Add ${title("miswak")}` })).toBeNull();
    expect(screen.queryByText(`Up to ${SUNNAH_HABITS_MAX_SELECTED} habits`)).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: `Add ${title("smile")}` }));
    expect(mockActions.add).toHaveBeenCalledWith("smile");
  });

  it("disables adding once the list is full", async () => {
    const selected = [
      ...ALL_IDS.slice(0, 2),
      ...Array.from({ length: SUNNAH_HABITS_MAX_SELECTED - 2 }, (_, i) => `custom:${i}`),
    ];
    await setup({ selected });
    expect(screen.getByText(`Up to ${SUNNAH_HABITS_MAX_SELECTED} habits`)).toBeTruthy();
    expect(screen.getByRole("button", { name: `Add ${title("smile")}` })).toBeDisabled();

    await fireEvent.changeText(customField(), "Read a page");
    expect(customAdd()).toBeDisabled();
    await act(async () => {
      await fireEvent(customField(), "submitEditing");
    });
    expect(mockActions.addCustom).not.toHaveBeenCalled();
  });

  it("drops the catalog section once every catalog habit is on the list", async () => {
    await setup({ selected: ALL_IDS });
    expect(screen.queryByText(H.addMore)).toBeNull();
  });

  it("adds a trimmed custom habit and clears the field", async () => {
    await setup();
    expect(customAdd()).toBeDisabled();
    await fireEvent.changeText(customField(), "  Read a page  ");
    expect(customAdd()).toBeEnabled();

    await fireEvent.press(customAdd());
    expect(mockActions.addCustom).toHaveBeenCalledWith("Read a page");
    expect(customField().props.value).toBe("");
  });

  it("ignores submitting a blank custom title", async () => {
    await setup();
    await fireEvent.changeText(customField(), "   ");
    await act(async () => {
      await fireEvent(customField(), "submitEditing");
    });
    expect(mockActions.addCustom).not.toHaveBeenCalled();
  });

  it("closes from Done", async () => {
    const { onClose } = await setup();
    await fireEvent.press(screen.getByRole("button", { name: H.doneEditing }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers catalog habits only on TV (no custom field), with TV-sized targets", async () => {
    onPlatform({ OS: "android", isTV: true });
    await setup();
    expect(screen.queryByLabelText(H.customLabel)).toBeNull();
    expect(screen.queryByText(H.customHint)).toBeNull();
    const add = screen.getByRole("button", { name: `Add ${title("smile")}` });
    expect(ancestorProps(add, (props) => "hitTarget" in props).hitTarget).toBe(
      TvLayout.minFocusTargetDp,
    );
  });

  it("leaves the + buttons at their default size off TV", async () => {
    await setup();
    const add = screen.getByRole("button", { name: `Add ${title("smile")}` });
    expect(ancestorProps(add, (props) => "hitTarget" in props).hitTarget).toBeUndefined();
  });
});
