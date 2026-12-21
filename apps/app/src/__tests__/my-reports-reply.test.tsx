import { fireEvent, screen } from "@testing-library/react-native";

import MyReportsScreen from "@/app/settings/my-reports";
import i18n from "@/i18n";
import type { MyContentReport } from "@/lib/content-report-api";
import { setMockAuth } from "@/test-support/mocks/auth-provider";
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
