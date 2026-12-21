import { act, fireEvent, screen } from "@testing-library/react-native";

import { ZIKR_LIST_TITLE_MAX, ZikrListNameSheet } from "@/components/zikr/zikr-list-name-sheet";
import i18n from "@/i18n";
import { deferred } from "@/test-support/async";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const t = i18n.t.bind(i18n);
const CONFIRM = "Save name";

const nameField = () => screen.getByLabelText(t("zikrLists.nameLabel"));
const confirm = () => fireEvent.press(screen.getByRole("button", { name: CONFIRM }));

function sheet(props: {
  visible?: boolean;
  initialTitle?: string;
  onSubmit?: (title: string) => void | Promise<void>;
  onClose?: () => void;
}) {
  return (
    <ZikrListNameSheet
      visible={props.visible ?? true}
      initialTitle={props.initialTitle}
      title={t("zikrLists.renameTitle")}
      confirmLabel={CONFIRM}
      onClose={props.onClose ?? jest.fn()}
      onSubmit={props.onSubmit ?? jest.fn()}
    />
  );
}

beforeEach(resetToastMock);

describe("ZikrListNameSheet", () => {
  it("starts from the current name and submits the trimmed new one", async () => {
    const onSubmit = jest.fn();
    await renderWithTheme(sheet({ initialTitle: "Evening", onSubmit }));
    expect(nameField().props.value).toBe("Evening");
    expect(nameField().props.maxLength).toBe(ZIKR_LIST_TITLE_MAX);

    await fireEvent.changeText(nameField(), "  Night set  ");
    await fireEvent(nameField(), "submitEditing");
    expect(onSubmit).toHaveBeenCalledWith("Night set");
  });

  it("refuses a blank name", async () => {
    const onSubmit = jest.fn();
    await renderWithTheme(sheet({ onSubmit }));
    await fireEvent.changeText(nameField(), "   ");
    await confirm();
    expect(screen.getByText(t("zikrLists.nameRequired"))).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits once while a save is in flight, then allows another", async () => {
    const pending = deferred<void>();
    const onSubmit = jest.fn(() => pending.promise);
    await renderWithTheme(sheet({ initialTitle: "Morning", onSubmit }));

    await confirm();
    await fireEvent(nameField(), "submitEditing");
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await act(async () => pending.resolve());
    await confirm();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("says so when the name could not be saved", async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error("disk full"));
    await renderWithTheme(sheet({ initialTitle: "Morning", onSubmit }));
    await confirm();
    expect(mockToast.error).toHaveBeenCalledWith(t("common.saveFailed"));
  });

  it("cancels", async () => {
    const onClose = jest.fn();
    await renderWithTheme(sheet({ onClose }));
    await fireEvent.press(screen.getByRole("button", { name: t("common.cancel") }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("re-seeds the name and clears the error each time it opens", async () => {
    const { rerender } = await renderWithTheme(sheet({ initialTitle: "Old" }));
    await fireEvent.changeText(nameField(), "");
    await confirm();
    expect(screen.getByText(t("zikrLists.nameRequired"))).toBeTruthy();

    await rerender(sheet({ visible: false, initialTitle: "Old" }));
    expect(screen.queryByLabelText(t("zikrLists.nameLabel"))).toBeNull();
    await rerender(sheet({ initialTitle: "Old" }));
    expect(nameField().props.value).toBe("Old");
    expect(screen.queryByText(t("zikrLists.nameRequired"))).toBeNull();

    await rerender(sheet({ initialTitle: "Renamed elsewhere" }));
    expect(nameField().props.value).toBe("Renamed elsewhere");
  });
});
