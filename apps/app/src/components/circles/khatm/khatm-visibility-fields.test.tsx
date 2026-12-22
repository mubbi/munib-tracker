import type { CircleJoinMode, CircleVisibility } from "@munib-tracker/shared/circles";
import { fireEvent, screen } from "@testing-library/react-native";
import type { ComponentProps } from "react";

import { KhatmVisibilityFields } from "@/components/circles/khatm/khatm-visibility-fields";
import i18n from "@/i18n";
import { renderWithTheme } from "@/test-support/render";

const t = (key: string) => i18n.t(key);
const onVisibilityChange = jest.fn<void, [CircleVisibility]>();
const onJoinModeChange = jest.fn<void, [CircleJoinMode]>();

beforeEach(() => {
  onVisibilityChange.mockReset();
  onJoinModeChange.mockReset();
});

async function renderFields(props: Partial<ComponentProps<typeof KhatmVisibilityFields>> = {}) {
  await renderWithTheme(
    <KhatmVisibilityFields
      visibility="private"
      joinMode="instant"
      canSetVisibility
      canSetJoinMode
      isAccount
      onVisibilityChange={onVisibilityChange}
      onJoinModeChange={onJoinModeChange}
      {...props}
    />,
  );
}

const publicSwitch = () => screen.getByLabelText(t("khatmGroups.public.switchTitle"));
const joinMode = (mode: CircleJoinMode) =>
  screen.getByRole("radio", { name: t(`khatmGroups.public.joinMode.${mode}`) });
const note = () => screen.queryByTestId("khatm-visibility-note");

describe("KhatmVisibilityFields (D90)", () => {
  it("lets an owner with an account list the group, with no note", async () => {
    await renderFields();
    expect(publicSwitch()).not.toBeDisabled();
    expect(note()).toBeNull();
    // Join mode means nothing for a private group.
    expect(screen.queryByText(t("khatmGroups.public.joinModeLabel"))).toBeNull();
    await fireEvent(publicSwitch(), "valueChange", true);
    expect(onVisibilityChange).toHaveBeenCalledWith("public");
  });

  it("shows the join mode and its hint once public", async () => {
    await renderFields({ visibility: "public", joinMode: "approval" });
    expect(joinMode("approval")).toBeChecked();
    expect(screen.getByText(t("khatmGroups.public.joinModeHint.approval"))).toBeTruthy();
    await fireEvent.press(joinMode("instant"));
    expect(onJoinModeChange).toHaveBeenCalledWith("instant");
    await fireEvent(publicSwitch(), "valueChange", false);
    expect(onVisibilityChange).toHaveBeenCalledWith("private");
  });

  it("locks the switch for an admin and says only the owner can change it", async () => {
    await renderFields({ canSetVisibility: false, visibility: "public" });
    expect(publicSwitch()).toBeDisabled();
    expect(note()).toHaveTextContent(t("khatmGroups.public.ownerOnly"));
    // Admins still pick the join mode.
    expect(joinMode("approval")).not.toBeDisabled();
  });

  it("stops a guest owner from going public", async () => {
    await renderFields({ isAccount: false });
    expect(publicSwitch()).toBeDisabled();
    expect(note()).toHaveTextContent(t("khatmGroups.public.needsAccount"));
  });

  it("still lets a guest owner take a public group private", async () => {
    await renderFields({ isAccount: false, visibility: "public" });
    expect(publicSwitch()).not.toBeDisabled();
    expect(note()).toBeNull();
  });

  it("locks the join mode without the right to change it", async () => {
    await renderFields({ visibility: "public", canSetJoinMode: false });
    expect(joinMode("approval")).toBeDisabled();
  });

  it("locks everything while disabled (offline or saving)", async () => {
    await renderFields({ visibility: "public", disabled: true });
    expect(publicSwitch()).toBeDisabled();
    expect(joinMode("approval")).toBeDisabled();
  });
});
