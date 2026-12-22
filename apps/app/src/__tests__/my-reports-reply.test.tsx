import { fireEvent, screen } from "@testing-library/react-native";

import MyReportsScreen from "@/app/settings/my-reports";
import i18n from "@/i18n";
import type { MyContentReport } from "@/lib/content-report-api";
import { setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
const mockListReports = jest.fn();
jest.mock("@/lib/content-report-api", () => ({
  listContentReports: (...args: unknown[]) => mockListReports(...args),
}));

function report(overrides: Partial<MyContentReport> = {}): MyContentReport {
  return {
    id: "r1",
    status: "completed",
    issueType: "translation",
    description: "The meaning of this ayah reads oddly.",
    content: { contentId: "quran:1:1", snapshot: { title: "Al-Fatihah 1:1" } },
    attachmentCount: 0,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-02T10:00:00.000Z",
    resolvedAt: "2026-11-02T10:00:00.000Z",
    ...overrides,
  } as MyContentReport;
}

async function renderWith(items: MyContentReport[]) {
  mockListReports.mockResolvedValue({ items, total: items.length, page: 1, limit: 20 });
  await renderWithTheme(<MyReportsScreen />);
}

beforeEach(() => {
  resetExpoRouterMock();
  setMockAuth({ session: { accessToken: "tok" }, isGuest: false, isAuthenticated: true });
  mockListReports.mockReset();
});

// D84: the team's reply shows on the card (badge) and in the full report.
describe("My reports — reply from the team", () => {
  it("badges a replied report and shows the reply with its date in the full report", async () => {
    await renderWith([
      report({
        adminReply: "  Fixed in the next content update.  ",
        repliedAt: "2026-11-03T09:00:00.000Z",
      }),
    ]);
    expect(await screen.findByText(i18n.t("contentReport.replyBadge"))).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: /the team replied/ }));
    expect(screen.getByText(i18n.t("contentReport.replyTitle"))).toBeTruthy();
    expect(screen.getByText("Fixed in the next content update.")).toBeTruthy();
    expect(screen.getByText(/Replied on/)).toBeTruthy();
  });

  it.each([
    ["an older API (no field)", {}],
    ["no reply yet", { adminReply: null, repliedAt: null }],
    ["a blank reply", { adminReply: "   " }],
  ])("shows no reply for %s", async (_label, overrides) => {
    await renderWith([report(overrides)]);
    await fireEvent.press(await screen.findByRole("button", { name: /Al-Fatihah 1:1/ }));
    expect(screen.queryByText(i18n.t("contentReport.replyBadge"))).toBeNull();
    expect(screen.queryByTestId("report-reply")).toBeNull();
  });
});

describe("My reports — list states", () => {
  it("asks a guest to sign in instead of loading", async () => {
    setMockAuth({ session: { accessToken: "guest-tok" }, isGuest: true, isAuthenticated: false });
    await renderWithTheme(<MyReportsScreen />);

    expect(screen.getByText(i18n.t("contentReport.myReportsGuest"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("contentReport.signInCta") }));
    expect(mockRouter.push).toHaveBeenCalledWith("/profile");
    expect(mockListReports).not.toHaveBeenCalled();
  });

  it("shows the empty list without a request while there is no session yet", async () => {
    setMockAuth({ session: null, isGuest: false });
    await renderWithTheme(<MyReportsScreen />);

    expect(await screen.findByText(i18n.t("contentReport.emptyTitle"))).toBeTruthy();
    expect(mockListReports).not.toHaveBeenCalled();
  });

  it.each([
    ["an unexplained error", new Error("boom")],
    ["a rejection without an error", undefined],
  ])("shows only the failure title for %s, then retries", async (_label, error) => {
    mockListReports.mockRejectedValueOnce(error);
    await renderWithTheme(<MyReportsScreen />);

    expect(await screen.findByText(i18n.t("contentReport.loadFailed"))).toBeTruthy();
    expect(screen.queryByText(i18n.t("uiFeedback.needsInternet"))).toBeNull();
    expect(screen.queryByText(i18n.t("uiFeedback.serverError"))).toBeNull();

    mockListReports.mockResolvedValueOnce({ items: [report()], total: 1, page: 1, limit: 20 });
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("common.tryAgain") }));
    expect(await screen.findByText("Al-Fatihah 1:1")).toBeTruthy();
    expect(mockListReports).toHaveBeenCalledTimes(2);
  });

  it.each(["pending", "in_review", "in_progress", "completed", "cancelled", "spam"] as const)(
    "labels a %s report with its status",
    async (status) => {
      await renderWith([report({ status })]);
      expect(await screen.findByText(i18n.t(`contentReport.status.${status}`))).toBeTruthy();
    },
  );

  it("falls back to the content id without a snapshot title and counts attachments", async () => {
    await renderWith([report({ content: { contentId: "hadith:bukhari:1" }, attachmentCount: 2 })]);

    expect(await screen.findByText("hadith:bukhari:1")).toBeTruthy();
    expect(screen.getByText(i18n.t("contentReport.attachmentCount", { count: 2 }))).toBeTruthy();
  });
});

describe("My reports — full report", () => {
  async function openFirst(overrides: Partial<MyContentReport> = {}) {
    await renderWith([report(overrides)]);
    await fireEvent.press(await screen.findByRole("button", { name: /Al-Fatihah 1:1/ }));
  }

  it("shows a reply without a date when the API sent none, and no resolved date while open", async () => {
    await openFirst({ adminReply: "Looking into it.", repliedAt: null, resolvedAt: null });

    expect(screen.getByText("Looking into it.")).toBeTruthy();
    expect(screen.queryByText(/Replied on/)).toBeNull();
    expect(screen.queryByText(/Resolved on/)).toBeNull();
  });

  it.each([
    ["Done", () => screen.getByRole("button", { name: i18n.t("common.done") })],
    ["the sheet's close control", () => screen.getByTestId("sheet-close")],
  ])("closes with %s", async (_label, control) => {
    await openFirst();
    expect(screen.getByTestId("sheet")).toBeTruthy();

    await fireEvent.press(control());
    expect(screen.queryByTestId("sheet")).toBeNull();
  });
});
