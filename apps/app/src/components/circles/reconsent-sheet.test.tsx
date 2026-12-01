import { act, fireEvent, screen } from "@testing-library/react-native";

import i18n from "@/i18n";
import { makeChildProfile } from "@/test-support/circles";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { createQueryWrapper } from "@/test-support/nearby";
import { settleQueries } from "@/test-support/query-client";
import { renderWithTheme } from "@/test-support/render";

jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/lib/circles/api", () => ({
  ...jest.requireActual("@/lib/circles/api"),
  confirmChildConsent: jest.fn(async () => undefined),
  deleteChild: jest.fn(async () => undefined),
}));

import * as api from "@/lib/circles/api";

import { ReconsentSheet } from "./reconsent-sheet";

const t = i18n.t.bind(i18n);

beforeEach(() => {
  resetAuthMock();
  setMockAuth({
    session: { accessToken: "tok", userId: "u-1" },
    isAuthenticated: true,
    isGuest: false,
  });
  resetToastMock();
  jest.mocked(api.deleteChild).mockClear();
  jest.mocked(api.confirmChildConsent).mockReset();
  jest.mocked(api.confirmChildConsent).mockImplementation(async () => undefined);
});

async function renderSheet(pending = [makeChildProfile({ consentPending: true })]) {
  const onDone = jest.fn();
  const { client, QueryWrapper } = createQueryWrapper();
  await renderWithTheme(
    <QueryWrapper>
      <ReconsentSheet circleId="c-1" pending={pending} onDone={onDone} />
    </QueryWrapper>,
  );
  return { onDone, client };
}

describe("ReconsentSheet (D34)", () => {
  it("deleting the transferred profiles needs a second, explicit tap", async () => {
    const { onDone, client } = await renderSheet();
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.delete")));
    });
    expect(api.deleteChild).not.toHaveBeenCalled();
    expect(screen.getByText(t("family.reconsent.deleteConfirm"))).toBeTruthy();

    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.delete")));
    });
    expect(api.deleteChild).toHaveBeenCalledWith("tok", "c-1", "child-1");
    expect(onDone).toHaveBeenCalled();
    await settleQueries(client);
  });

  it("cancel steps back without deleting", async () => {
    await renderSheet();
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.delete")));
    });
    await act(async () => {
      await fireEvent.press(screen.getByText(t("common.cancel")));
    });
    expect(screen.queryByText(t("family.reconsent.deleteConfirm"))).toBeNull();
    expect(api.deleteChild).not.toHaveBeenCalled();
  });
});

describe("ReconsentSheet confirming consent", () => {
  const DAY = 86_400_000;

  it("names every profile and shows the nearest deletion deadline", async () => {
    const now = Date.now();
    await renderSheet([
      makeChildProfile({
        id: "child-1",
        nickname: "Ali",
        consentPending: true,
        consentPendingUntil: new Date(now + 10 * DAY).toISOString(),
      }),
      makeChildProfile({
        id: "child-2",
        nickname: "Sara",
        consentPending: true,
        consentPendingUntil: new Date(now + 3.5 * DAY).toISOString(),
      }),
      makeChildProfile({ id: "child-3", nickname: "Musa", consentPending: true }),
    ]);
    expect(screen.getByText(/have moved to you: Ali, Sara, Musa./)).toBeTruthy();
    expect(screen.getByText(t("family.reconsent.deadline", { count: 4 }))).toBeTruthy();
  });

  it("hides the deadline when no profile has one", async () => {
    await renderSheet();
    expect(screen.queryByText(/they will be deleted in/)).toBeNull();
  });

  it("only confirms once the consent switch is on, then confirms every profile", async () => {
    const { onDone, client } = await renderSheet([
      makeChildProfile({ id: "child-1", consentPending: true }),
      makeChildProfile({ id: "child-2", consentPending: true }),
    ]);
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.confirm")));
    });
    expect(api.confirmChildConsent).not.toHaveBeenCalled();

    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.consent.confirm")));
    });
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.confirm")));
    });
    expect(api.confirmChildConsent).toHaveBeenCalledWith("tok", "c-1", "child-1", "2026-11");
    expect(api.confirmChildConsent).toHaveBeenCalledWith("tok", "c-1", "child-2", "2026-11");
    expect(mockToast.success).toHaveBeenCalledWith(t("family.reconsent.confirmed"));
    expect(onDone).toHaveBeenCalledTimes(1);
    await settleQueries(client);
  });

  it("keeps the sheet open with a failure toast when confirming fails", async () => {
    jest.mocked(api.confirmChildConsent).mockRejectedValueOnce(new Error("boom"));
    const { onDone, client } = await renderSheet();
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.consent.confirm")));
    });
    await act(async () => {
      await fireEvent.press(screen.getByText(t("family.reconsent.confirm")));
    });
    expect(mockToast.error).toHaveBeenCalledWith(t("uiFeedback.actionFailed"));
    expect(onDone).not.toHaveBeenCalled();
    await settleQueries(client);
  });
});
