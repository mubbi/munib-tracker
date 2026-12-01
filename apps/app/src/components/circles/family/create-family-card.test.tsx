import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { CreateFamilyCard } from "@/components/circles/family/create-family-card";
import { type CircleDetail, createCircle } from "@/lib/circles/api";
import { deferred } from "@/test-support/async";
import { makeCircleDetail } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { setPlatform } from "@/test-support/platform";
import { settleQueries } from "@/test-support/query-client";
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

beforeEach(() => {
  resetAuthMock();
  setMockAuth({ session: { accessToken: "tok", userId: "u-1" }, isGuest: false });
  resetToastMock();
  create.mockReset().mockResolvedValue(makeCircleDetail({ type: "family" }));
});

async function renderCard() {
  const { client, QueryWrapper } = createQueryWrapper();
  await renderWithTheme(
    <QueryWrapper>
      <CreateFamilyCard />
    </QueryWrapper>,
  );
  return { client };
}

describe("CreateFamilyCard", () => {
  it("needs a circle name before Create enables", async () => {
    await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "   ");
    await fireEvent.press(screen.getByText("Create family circle"));
    expect(create).not.toHaveBeenCalled();
  });

  it("creates a family circle with trimmed names", async () => {
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "  Our family ");
    await fireEvent.changeText(screen.getByLabelText("Your name in this circle"), " Abu Ali ");
    await fireEvent.press(screen.getByText("Create family circle"));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Family circle created"));
    expect(create).toHaveBeenCalledWith("tok", {
      type: "family",
      name: "Our family",
      displayName: "Abu Ali",
    });
    await settleQueries(client);
  });

  it("omits a blank display name", async () => {
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "Home");
    await fireEvent.press(screen.getByText("Create family circle"));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith("tok", {
        type: "family",
        name: "Home",
        displayName: undefined,
      }),
    );
    await settleQueries(client);
  });

  it("shows 'Please wait…' and blocks a second tap while creating", async () => {
    const pending = deferred<CircleDetail>();
    create.mockReturnValueOnce(pending.promise);
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "Home");
    await fireEvent.press(screen.getByText("Create family circle"));
    const working = await screen.findByText("Please wait…");
    await fireEvent.press(working);
    expect(create).toHaveBeenCalledTimes(1);
    pending.resolve(makeCircleDetail({ type: "family" }));
    expect(await screen.findByText("Create family circle")).toBeTruthy();
    await settleQueries(client);
  });

  it("toasts the failure", async () => {
    create.mockRejectedValueOnce(new Error("boom"));
    const { client } = await renderCard();
    await fireEvent.changeText(screen.getByLabelText("Circle name"), "Home");
    await fireEvent.press(screen.getByText("Create family circle"));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("That didn't work. Try again."),
    );
    expect(mockToast.success).not.toHaveBeenCalled();
    await settleQueries(client);
  });

  it("shows only the phone setup note on TV", async () => {
    const restore = setPlatform({ isTV: true });
    try {
      await renderCard();
      expect(
        screen.getByText(
          "Set up your family circle on your phone. This screen is view-only on TV.",
        ),
      ).toBeTruthy();
      expect(screen.queryByText("Create family circle")).toBeNull();
    } finally {
      restore();
    }
  });
});
