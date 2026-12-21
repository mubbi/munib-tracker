import { act, fireEvent, screen } from "@testing-library/react-native";

import { UpdateRequiredModal } from "@/components/app-update/update-required-modal";
import { useThemeTokens } from "@/hooks/use-theme-tokens";
import { pressableProps } from "@/test-support/fiber";
import { buildAppVersionMeta } from "@/test-support/fixtures/app-version";
import {
  mockAppUpdateActions,
  resetAppUpdateActionsMock,
} from "@/test-support/mocks/app-update-actions";
import { mockAppVersion, resetAppVersionMock } from "@/test-support/mocks/app-version-provider";
import { usePlatform } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/app-version-provider",
  () => require("@/test-support/mocks/app-version-provider").appVersionProviderMock,
);
jest.mock(
  "@/lib/app/app-update-actions",
  () => require("@/test-support/mocks/app-update-actions").appUpdateActionsMock,
);

type Props = Parameters<typeof UpdateRequiredModal>[0];

async function renderModal(overrides: Partial<Props> = {}) {
  await renderWithTheme(
    <UpdateRequiredModal visible meta={buildAppVersionMeta()} isHard={false} {...overrides} />,
  );
}

describe("UpdateRequiredModal", () => {
  beforeEach(() => {
    resetAppVersionMock();
    resetAppUpdateActionsMock();
  });

  it("renders nothing while hidden", async () => {
    await renderModal({ visible: false });
    expect(screen.queryByText("Update available")).toBeNull();
  });

  it("shows a soft update with the version jump", async () => {
    await renderModal();
    expect(screen.getByText("New version")).toBeTruthy();
    expect(screen.getByText("v1.0.0")).toBeTruthy();
    expect(screen.getByText("v1.2.0")).toBeTruthy();
    expect(screen.getByText(/Version 1.2.0 is ready/)).toBeTruthy();
  });

  it("updates through the app-update action", async () => {
    await renderModal();
    await fireEvent.press(screen.getByText("Update now"));
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ latestVersion: "1.2.0" }),
      expect.objectContaining({ isHard: false }),
    );
  });

  it("dismisses via Remind me in Settings", async () => {
    await renderModal();
    await fireEvent.press(screen.getByText("Remind me in Settings"));
    expect(mockAppVersion.dismissUpdatePrompt).toHaveBeenCalled();
  });

  it('offers "Not now" when the prompt will return next launch', async () => {
    mockAppVersion.repromptsEveryLaunch = true;
    await renderModal();
    expect(screen.queryByText("Remind me in Settings")).toBeNull();
    await fireEvent.press(screen.getByText("Not now"));
    expect(mockAppVersion.dismissUpdatePrompt).toHaveBeenCalled();
  });

  it("has no invisible close target (the sheet's close button dismisses)", async () => {
    await renderModal();
    expect(screen.queryByLabelText("Close")).toBeNull();
  });

  it("uses the destructive button for a required update (no fill override)", async () => {
    const { tokens } = (await renderHookWithTheme(() => useThemeTokens())).result.current;
    await renderModal({ isHard: true });
    const button = screen.getByRole("button", { name: "Update now" });
    const style = flattenStyle(
      pressableProps<{ style: (state: { pressed: boolean }) => object }>(button).style({
        pressed: false,
      }),
    );
    expect(style.backgroundColor).toBe(tokens.status.danger.fill);
  });

  it("dismisses when the sheet closes", async () => {
    await renderModal();
    await fireEvent.press(screen.getByTestId("sheet-close"));
    expect(mockAppVersion.dismissUpdatePrompt).toHaveBeenCalled();
  });

  it("shows a full-screen hard update without a dismiss option", async () => {
    mockAppVersion.clientVersion = "1.2.0";
    await renderModal({ isHard: true });
    expect(screen.getByText("Update required")).toBeTruthy();
    expect(screen.getByText(/to keep using the app/)).toBeTruthy();
    // The translated body already says it is required — no repeated note.
    expect(screen.queryByText("This update is required to continue.")).toBeNull();
    expect(screen.queryByText("Remind me in Settings")).toBeNull();
    expect(screen.queryByText("v1.2.0")).toBeNull();
  });

  it("prefers the server message", async () => {
    await renderModal({
      meta: buildAppVersionMeta({ message: "Critical fix" }),
      presentation: "fullscreen",
    });
    expect(screen.getByText("Critical fix")).toBeTruthy();
  });

  it("restates that a hard update is required when ops replaced the body text", async () => {
    await renderModal({ isHard: true, meta: buildAppVersionMeta({ message: "Critical fix" }) });
    expect(screen.getByText("Critical fix")).toBeTruthy();
    expect(screen.getByText("This update is required to continue.")).toBeTruthy();
  });

  it("puts the update action above the dismiss action", async () => {
    await renderModal();
    const buttons = screen.getAllByRole("button");
    const update = screen.getByRole("button", { name: "Update now" });
    const remind = screen.getByRole("button", { name: "Remind me in Settings" });
    expect(buttons.indexOf(update)).toBeLessThan(buttons.indexOf(remind));
  });

  it("reads the version jump as one phrase", async () => {
    await renderModal();
    expect(screen.getByLabelText("Your version 1.0.0, Latest 1.2.0")).toBeTruthy();
  });

  it("ignores repeat presses while the store is opening", async () => {
    let finish: (opened: boolean) => void = () => {};
    mockAppUpdateActions.performAppUpdate.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    await renderModal();
    await fireEvent.press(screen.getByText("Update now"));
    await fireEvent.press(screen.getByText("Update now"));
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledTimes(1);
    await act(async () => finish(true));
    await fireEvent.press(screen.getByText("Update now"));
    expect(mockAppUpdateActions.performAppUpdate).toHaveBeenCalledTimes(2);
  });

  it("says so when no store could be opened", async () => {
    mockAppUpdateActions.performAppUpdate.mockResolvedValueOnce(false);
    await renderModal();
    expect(screen.queryByRole("alert")).toBeNull();
    await fireEvent.press(screen.getByText("Update now"));
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't open the store/);
  });

  it.each([
    [false, /Reload to get the latest version/],
    [true, /force-refresh the page/],
  ])("offers a reload on web (hard=%s)", async (isHard, hint) => {
    mockAppUpdateActions.web = true;
    await renderModal({ isHard });
    expect(screen.getByText("Reload")).toBeTruthy();
    expect(screen.getByText(hint)).toBeTruthy();
  });

  describe("on web", () => {
    usePlatform({ OS: "web" });

    it("tags the hard-update root for the web lock", async () => {
      await renderModal({ isHard: true });
      expect(screen.getByText("Update required")).toBeTruthy();
    });
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("drops the invisible close target", async () => {
      await renderModal();
      expect(screen.queryByLabelText("Close")).toBeNull();
      expect(screen.getByText("Update now")).toBeTruthy();
    });
  });
});
