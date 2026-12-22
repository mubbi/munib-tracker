import { fireEvent, screen } from "@testing-library/react-native";

import { AdhkarPlacementPicker } from "@/components/zikr/adhkar-placement-picker";
import i18n from "@/i18n";
import { type AdhkarPlacement, EMPTY_PLACEMENT } from "@/lib/zikr-lists";
import { buildCustomZikrList } from "@/test-support/fixtures/zikr";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);

const t = i18n.t.bind(i18n);
const checkbox = (name: string) => screen.getByRole("checkbox", { name });

const LISTS = [
  buildCustomZikrList({ id: "zlist_1", title: "Travel" }),
  buildCustomZikrList({ id: "zlist_2", title: "" }),
];

async function renderPicker(value: AdhkarPlacement = EMPTY_PLACEMENT, lists = LISTS) {
  const onChange = jest.fn();
  await renderWithTheme(<AdhkarPlacementPicker value={value} onChange={onChange} lists={lists} />);
  return onChange;
}

describe("AdhkarPlacementPicker", () => {
  it("adds and removes a built-in set", async () => {
    const onChange = await renderPicker({ ...EMPTY_PLACEMENT, categories: ["morning"] });
    expect(checkbox(t("zikrCat.morning"))).toBeChecked();

    await fireEvent.press(checkbox(t("zikrCat.morning")));
    expect(onChange).toHaveBeenLastCalledWith(EMPTY_PLACEMENT);

    await fireEvent.press(checkbox(t("zikrCat.evening")));
    expect(onChange).toHaveBeenLastCalledWith({
      ...EMPTY_PLACEMENT,
      categories: ["morning", "evening"],
    });
  });

  it("asks which Salah only once After Salah is picked", async () => {
    await renderPicker();
    expect(screen.queryByText(t("zikrLists.placement.afterSalahTitle"))).toBeNull();
  });

  it("toggles the Salah an after-Salah zikr follows", async () => {
    const value: AdhkarPlacement = {
      ...EMPTY_PLACEMENT,
      categories: ["after_prayer"],
      afterSalahPrayers: ["fajr"],
    };
    const onChange = await renderPicker(value);
    expect(screen.getByText(t("zikrLists.placement.afterSalahHint"))).toBeTruthy();

    await fireEvent.press(checkbox(t("prayers.witr")));
    expect(onChange).toHaveBeenLastCalledWith({ ...value, afterSalahPrayers: ["fajr", "witr"] });

    await fireEvent.press(checkbox(t("prayers.fajr")));
    expect(onChange).toHaveBeenLastCalledWith({ ...value, afterSalahPrayers: [] });
  });

  it("lists the user's own lists, naming an untitled one", async () => {
    const onChange = await renderPicker({ ...EMPTY_PLACEMENT, lists: ["zlist_1"] });
    expect(checkbox("Travel")).toBeChecked();

    await fireEvent.press(checkbox(t("zikrLists.listFallbackTitle")));
    expect(onChange).toHaveBeenLastCalledWith({
      ...EMPTY_PLACEMENT,
      lists: ["zlist_1", "zlist_2"],
    });
  });

  it("hides the My lists group when the user has none", async () => {
    await renderPicker(EMPTY_PLACEMENT, []);
    expect(screen.queryByText(t("zikrLists.placement.myLists"))).toBeNull();
  });
});
