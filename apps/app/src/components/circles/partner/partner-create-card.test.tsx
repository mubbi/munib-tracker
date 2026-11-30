import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { PartnerCreateCard } from "@/components/circles/partner/partner-create-card";
import { type CircleDetail, createCircle } from "@/lib/circles/api";
import { deferred } from "@/test-support/async";
import { makeCircleDetail } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { renderWithTheme } from "@/test-support/render";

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
  createCircle: jest.fn(),
}));

const create = jest.mocked(createCircle);
const created = makeCircleDetail({ id: "c-p", type: "partner", name: "Duo" });

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  create.mockReset().mockResolvedValue(created);
});

async function renderCard() {
  const onCreated = jest.fn();
  const { QueryWrapper } = createQueryWrapper();
  await renderWithTheme(
    <QueryWrapper>
      <PartnerCreateCard onCreated={onCreated} />
    </QueryWrapper>,
  );
  return { onCreated };
}

describe("PartnerCreateCard", () => {
  it("falls back to the default circle name and no display name", async () => {
    const { onCreated } = await renderCard();
    await fireEvent.press(screen.getByText("Create circle"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(create).toHaveBeenCalledWith("tok", { type: "partner", name: "Our circle" });
  });

  it("sends the trimmed circle and display names", async () => {
    const { onCreated } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "  Duo ");
    await fireEvent.changeText(screen.getByLabelText("Your name in this circle"), " Umm Ali ");
    await fireEvent.press(screen.getByText("Create circle"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith("tok", {
      type: "partner",
      name: "Duo",
      displayName: "Umm Ali",
    });
  });

  it("blocks a second tap while creating", async () => {
    const pending = deferred<CircleDetail>();
    create.mockReturnValueOnce(pending.promise);
    const { onCreated } = await renderCard();
    await fireEvent.press(screen.getByText("Create circle"));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    // isPending reaches the button on TanStack's batched notify — wait for the disabled state.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create circle" })).toBeDisabled(),
    );
    await fireEvent.press(screen.getByText("Create circle"));
    expect(create).toHaveBeenCalledTimes(1);
    pending.resolve(created);
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it("toasts and stays put when creating fails", async () => {
    create.mockRejectedValueOnce(new Error("boom"));
    const { onCreated } = await renderCard();
    await fireEvent.press(screen.getByText("Create circle"));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("Couldn't create the circle. Please try again."),
    );
    expect(onCreated).not.toHaveBeenCalled();
  });
});
