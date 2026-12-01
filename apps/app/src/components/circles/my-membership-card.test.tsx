import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { MyMembershipCard } from "@/components/circles/my-membership-card";
import { leaveCircle, updateMyMembership } from "@/lib/circles/api";
import { makeCircleMember } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  updateMyMembership: jest.fn(async () => undefined),
  leaveCircle: jest.fn(async () => undefined),
}));

const update = jest.mocked(updateMyMembership);
const leave = jest.mocked(leaveCircle);

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  update.mockReset().mockResolvedValue(undefined as never);
  leave.mockReset().mockResolvedValue(undefined);
});

type CardProps = Parameters<typeof MyMembershipCard>[0];

async function renderCard(props: Partial<CardProps> = {}) {
  const onLeft = jest.fn();
  const { client, QueryWrapper } = createQueryWrapper();
  const base = {
    circleId: "c-1",
    me: makeCircleMember({ isMe: true, displayName: "Aisha" }),
    showPause: true,
    onLeft,
    ...props,
  };
  const view = await renderWithTheme(
    <QueryWrapper>
      <MyMembershipCard {...base} />
    </QueryWrapper>,
  );
  return {
    onLeft,
    client,
    rerender: async (next: Partial<CardProps>) => {
      await view.rerender(
        <QueryWrapper>
          <MyMembershipCard {...base} {...next} />
        </QueryWrapper>,
      );
    },
  };
}

const NAME_FIELD = "Your name in this circle";

describe("MyMembershipCard name", () => {
  it("prefills the circle name and keeps Save disabled until it changes", async () => {
    await renderCard();
    expect(screen.getByLabelText(NAME_FIELD).props.value).toBe("Aisha");
    await fireEvent.press(screen.getByText("Save name"));
    expect(update).not.toHaveBeenCalled();
  });

  it("saves a trimmed name with the session token", async () => {
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText(NAME_FIELD), "  Umm Ali  ");
    await fireEvent.press(screen.getByText("Save name"));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Name saved"));
    expect(update).toHaveBeenCalledWith("tok", "c-1", { displayName: "Umm Ali" });
    await settleQueries(client);
  });

  it("clears the name (null) when submitted blank from the keyboard", async () => {
    const { client } = await renderCard();
    const field = screen.getByLabelText(NAME_FIELD);
    await fireEvent.changeText(field, "   ");
    await fireEvent(field, "submitEditing");
    await waitFor(() => expect(update).toHaveBeenCalledWith("tok", "c-1", { displayName: null }));
    await settleQueries(client);
  });

  it("toasts an error when saving fails", async () => {
    update.mockRejectedValueOnce(new Error("boom"));
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText(NAME_FIELD), "New");
    await fireEvent.press(screen.getByText("Save name"));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("That didn't go through. Please try again."),
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("starts empty without a member row and re-seeds when the saved name changes", async () => {
    const { rerender } = await renderCard({ me: undefined });
    expect(screen.getByLabelText(NAME_FIELD).props.value).toBe("");
    await rerender({ me: makeCircleMember({ isMe: true, displayName: "Maryam" }) });
    expect(screen.getByLabelText(NAME_FIELD).props.value).toBe("Maryam");
  });

  it("treats a member with no display name as an empty saved name", async () => {
    await renderCard({ me: makeCircleMember({ isMe: true, displayName: null as never }) });
    expect(screen.getByLabelText(NAME_FIELD).props.value).toBe("");
    await fireEvent.press(screen.getByText("Save name"));
    expect(update).not.toHaveBeenCalled();
  });
});

describe("MyMembershipCard pause", () => {
  it("is hidden outside partner circles", async () => {
    await renderCard({ showPause: false });
    expect(screen.queryByLabelText("Pause sharing")).toBeNull();
  });

  it("pauses sharing", async () => {
    const { client } = await renderCard();
    await fireEvent.press(screen.getByLabelText("Pause sharing"));
    await waitFor(() => expect(mockToast.info).toHaveBeenCalledWith("Sharing paused"));
    expect(update).toHaveBeenCalledWith("tok", "c-1", { paused: true });
    await settleQueries(client);
  });

  it("resumes sharing", async () => {
    const { client } = await renderCard({ me: makeCircleMember({ isMe: true, paused: true }) });
    await fireEvent.press(screen.getByLabelText("Pause sharing"));
    await waitFor(() => expect(mockToast.info).toHaveBeenCalledWith("Sharing resumed"));
    expect(update).toHaveBeenCalledWith("tok", "c-1", { paused: false });
    await settleQueries(client);
  });

  it("defaults to not paused without a member row", async () => {
    await renderCard({ me: undefined });
    expect(screen.getByLabelText("Pause sharing").props.accessibilityState).toMatchObject({
      checked: false,
    });
  });

  it("toasts an error when the toggle fails", async () => {
    update.mockRejectedValueOnce(new Error("boom"));
    const { client } = await renderCard();
    await fireEvent.press(screen.getByLabelText("Pause sharing"));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("That didn't go through. Please try again."),
    );
    expect(mockToast.info).not.toHaveBeenCalled();
    await settleQueries(client);
  });
});

describe("MyMembershipCard leave", () => {
  it("asks first, then leaves silently and reports back", async () => {
    const { onLeft, client } = await renderCard();
    expect(screen.queryByText("Leave this circle?")).toBeNull();
    await fireEvent.press(screen.getByText("Leave circle"));
    expect(screen.getByText("Leave this circle?")).toBeTruthy();
    const buttons = screen.getAllByText("Leave circle");
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(onLeft).toHaveBeenCalledTimes(1));
    expect(leave).toHaveBeenCalledWith("tok", "c-1");
    expect(screen.queryByText("Leave this circle?")).toBeNull();
    await settleQueries(client);
  });

  it("cancel closes the dialog without leaving", async () => {
    const { onLeft } = await renderCard();
    await fireEvent.press(screen.getByText("Leave circle"));
    await fireEvent.press(screen.getByText("Cancel"));
    expect(screen.queryByText("Leave this circle?")).toBeNull();
    expect(leave).not.toHaveBeenCalled();
    expect(onLeft).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the error when leaving fails", async () => {
    leave.mockRejectedValueOnce(new Error("boom"));
    const { onLeft, client } = await renderCard();
    await fireEvent.press(screen.getByText("Leave circle"));
    const buttons = screen.getAllByText("Leave circle");
    await fireEvent.press(buttons[buttons.length - 1]);
    expect(await screen.findByText("That didn't go through. Please try again.")).toBeTruthy();
    expect(onLeft).not.toHaveBeenCalled();
    await settleQueries(client);
  });
});
