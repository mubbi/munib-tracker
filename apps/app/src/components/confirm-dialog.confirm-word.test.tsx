import { fireEvent, screen } from "@testing-library/react-native";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);

type Props = Parameters<typeof ConfirmDialog>[0];

const renderDialog = async (props: Partial<Props> = {}) => {
  const handlers = { onConfirm: jest.fn(), onClose: jest.fn() };
  await renderWithTheme(
    <ConfirmDialog visible title="Make Bilal a parent?" {...handlers} {...props} />,
  );
  return handlers;
};

const button = (name: string) => screen.getByRole("button", { name });
const isDisabled = (name: string) => button(name).props.accessibilityState?.disabled === true;
const LABEL = "Type their name, Bilal, to confirm";

describe("ConfirmDialog typed confirmation: loose match", () => {
  it("keeps Confirm off until the name matches, ignoring case and accents", async () => {
    const { onConfirm } = await renderDialog({
      confirmWord: "Bïlal",
      confirmWordMatch: "loose",
      confirmWordLabel: LABEL,
    });
    expect(isDisabled("Confirm")).toBe(true);
    await fireEvent.changeText(screen.getByLabelText(LABEL), "bil");
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText(LABEL), "  BILAL ");
    expect(isDisabled("Confirm")).toBe(false);
    await fireEvent.press(button("Confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("matches an Arabic name typed without harakat or with Urdu letter forms", async () => {
    await renderDialog({
      confirmWord: "عَلِيّ",
      confirmWordMatch: "loose",
      confirmWordLabel: LABEL,
    });
    await fireEvent.changeText(screen.getByLabelText(LABEL), "علی");
    expect(isDisabled("Confirm")).toBe(false);
  });

  it("shows the helper line and doesn't force capitals for names", async () => {
    await renderDialog({
      confirmWord: "Bilal",
      confirmWordMatch: "loose",
      confirmWordLabel: LABEL,
      confirmWordHint: "Capital letters don't matter.",
    });
    expect(screen.getByText("Capital letters don't matter.")).toBeTruthy();
    expect(screen.getByLabelText(LABEL).props.autoCapitalize).toBe("none");
  });

  it("stays exact and capitalised by default (account deletion)", async () => {
    await renderDialog({ confirmWord: "DELETE" });
    const field = screen.getByLabelText("Type DELETE to confirm");
    expect(field.props.autoCapitalize).toBe("characters");
    await fireEvent.changeText(field, "delete");
    expect(isDisabled("Confirm")).toBe(true);
  });
});
