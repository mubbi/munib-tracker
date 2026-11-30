import type {
  DebtEntry,
  WasiyyahData,
  WasiyyahSettings,
  WasiyyahVersion,
} from "@munib-tracker/shared/types";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { WasiyyahOverview } from "@/components/wasiyyah/wasiyyah-overview";
import { useRecordFormat } from "@/hooks/use-record-format";
import i18n from "@/i18n";
import { emptyWasiyyahData } from "@/lib/wasiyyah/wasiyyah";
import { wasiyyahActions } from "@/lib/wasiyyah/wasiyyah-store";
import { deferred } from "@/test-support/async";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/components/self-review/vault-state-notice", () => ({
  VaultStateNotice: ({ status }: { status: string }) => {
    const { Text } = require("react-native");
    return <Text>{`vault-notice:${status}`}</Text>;
  },
}));
jest.mock("@/components/confirm-dialog", () => ({
  ConfirmDialog: ({
    visible,
    title,
    onConfirm,
    onClose,
  }: {
    visible: boolean;
    title: string;
    onConfirm: () => void;
    onClose: () => void;
  }) => {
    if (!visible) return null;
    const { Pressable, Text } = require("react-native");
    return (
      <>
        <Text>{title}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="dialog-confirm"
          onPress={onConfirm}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="dialog-cancel"
          onPress={onClose}
        />
      </>
    );
  },
}));

type WasiyyahState = {
  versions: WasiyyahVersion[];
  draft: WasiyyahData | null;
  settings: WasiyyahSettings;
  status: "idle" | "ready" | "locked" | "error";
  error: unknown;
  isReady: boolean;
};
let mockState: WasiyyahState;
jest.mock("@/lib/wasiyyah/wasiyyah-store", () => ({
  useWasiyyah: () => mockState,
  wasiyyahActions: {
    markReviewed: jest.fn(async () => undefined),
    setReviewInterval: jest.fn(async () => undefined),
    discardDraft: jest.fn(async () => undefined),
    deleteVersion: jest.fn(async () => undefined),
  },
}));
const mockDebts: DebtEntry[] = [];
jest.mock("@/lib/debts/debts-store", () => ({ useDebts: () => ({ debts: mockDebts }) }));
const mockExport = jest.fn();
jest.mock("@/lib/wasiyyah/use-wasiyyah-export", () => ({ useWasiyyahExport: () => mockExport }));

const TODAY = new Date(2026, 5, 15, 12, 0, 0);
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);
const button = (key: string) => screen.getByRole("button", { name: t(key) });
const queryButton = (key: string) => screen.queryByRole("button", { name: t(key) });

const data = (name: string): WasiyyahData => ({
  ...emptyWasiyyahData("2026-01-01", "USD"),
  testator: { name, date: "2026-01-01" },
});
const RECENT: WasiyyahVersion = {
  id: "v2",
  createdAt: new Date(2026, 2, 1, 12).toISOString(),
  data: data("Recent"),
};
const OLDER: WasiyyahVersion = {
  id: "v1",
  createdAt: new Date(2025, 0, 10, 12).toISOString(),
  data: data("Older"),
};

function setState(overrides: Partial<WasiyyahState> = {}) {
  mockState = {
    versions: [],
    draft: null,
    settings: { reviewIntervalMonths: 12 },
    status: "ready",
    error: null,
    isReady: true,
    ...overrides,
  };
}

async function formatDay(day: string) {
  const { result } = await renderHookWithTheme(() => useRecordFormat());
  return result.current.formatDate(day);
}

beforeEach(() => {
  jest.useFakeTimers({
    now: TODAY,
    doNotFake: [
      "nextTick",
      "setImmediate",
      "clearImmediate",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "queueMicrotask",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "requestIdleCallback",
      "cancelIdleCallback",
      "hrtime",
      "performance",
    ],
  });
  setState();
  resetExpoRouterMock();
  resetToastMock();
  jest.clearAllMocks();
  mockExport.mockResolvedValue("shared");
});
afterEach(() => jest.useRealTimers());

describe("WasiyyahOverview — vault state", () => {
  it.each(["locked", "error"] as const)("shows the vault notice when %s", async (status) => {
    setState({ status });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(`vault-notice:${status}`)).toBeTruthy();
    expect(screen.queryByText(t("wasiyyah.intro"))).toBeNull();
  });

  it("renders nothing until the vault has loaded", async () => {
    setState({ isReady: false, status: "idle" });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.queryByText(t("wasiyyah.intro"))).toBeNull();
  });
});

describe("WasiyyahOverview — nothing saved", () => {
  it("invites a first wasiyyah and links the debts record", async () => {
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(t("wasiyyah.status.none"))).toBeTruthy();
    expect(queryButton("wasiyyah.actions.print")).toBeNull();
    expect(screen.queryByText(t("wasiyyah.reviewInterval.title"))).toBeNull();
    expect(screen.queryByText(t("wasiyyah.versions.title"))).toBeNull();
    await fireEvent.press(button("wasiyyah.actions.start"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/wasiyyah/edit");
    await fireEvent.press(screen.getByText(t("wasiyyah.debtsLink")));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/debts");
  });

  it("continues a draft, and discards it only after confirming", async () => {
    setState({ draft: data("Draft") });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(t("wasiyyah.draftNote"))).toBeTruthy();
    expect(button("wasiyyah.actions.continue")).toBeTruthy();

    await fireEvent.press(button("wasiyyah.actions.discardDraft"));
    await fireEvent.press(screen.getByRole("button", { name: "dialog-cancel" }));
    expect(screen.queryByText(t("wasiyyah.discardDraftTitle"))).toBeNull();
    expect(wasiyyahActions.discardDraft).not.toHaveBeenCalled();

    await fireEvent.press(button("wasiyyah.actions.discardDraft"));
    await fireEvent.press(screen.getByRole("button", { name: "dialog-confirm" }));
    expect(wasiyyahActions.discardDraft).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t("wasiyyah.discardDraftTitle"))).toBeNull();
  });
});

describe("WasiyyahOverview — saved versions", () => {
  it("shows the last save and the next review, without a review button", async () => {
    const saved = await formatDay("2026-03-01");
    const due = await formatDay("2027-03-01");
    setState({ versions: [RECENT, OLDER] });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(t("wasiyyah.status.saved", { date: saved }))).toBeTruthy();
    expect(screen.getByText(t("wasiyyah.status.reviewDue", { date: due }))).toBeTruthy();
    expect(button("wasiyyah.actions.update")).toBeTruthy();
    expect(queryButton("wasiyyah.actions.markReviewed")).toBeNull();
    expect(screen.queryByText(t("wasiyyah.status.debtsChanged"))).toBeNull();
    expect(screen.getAllByText(t("wasiyyah.versions.current"))).toHaveLength(1);
  });

  it("prints the latest version and shows progress while it renders", async () => {
    const pending = deferred<string>();
    mockExport.mockReturnValueOnce(pending.promise);
    setState({ versions: [RECENT, OLDER] });
    await renderWithTheme(<WasiyyahOverview />);

    const [printLatest] = screen.getAllByRole("button", { name: t("wasiyyah.actions.print") });
    await fireEvent.press(printLatest as never);
    expect(mockExport).toHaveBeenCalledWith(RECENT.data);
    expect(button("common.export.preparing")).toBeDisabled();

    await act(async () => pending.resolve("unavailable"));
    expect(mockToast.info).toHaveBeenCalledWith(t("common.export.unavailable"));
    for (const print of screen.getAllByRole("button", { name: t("wasiyyah.actions.print") })) {
      expect(print).toBeEnabled();
    }
  });

  it("prints and deletes an older version after confirming", async () => {
    const olderDay = await formatDay("2025-01-10");
    setState({ versions: [RECENT, OLDER] });
    await renderWithTheme(<WasiyyahOverview />);
    const rowButton = (key: string) =>
      screen
        .getAllByRole("button", { name: t(key) })
        .find((node) => node.props.accessibilityHint === olderDay);

    await fireEvent.press(rowButton("wasiyyah.actions.print") as never);
    expect(mockExport).toHaveBeenLastCalledWith(OLDER.data);

    await fireEvent.press(rowButton("common.delete") as never);
    expect(screen.getByText(t("wasiyyah.versions.deleteTitle"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "dialog-cancel" }));
    expect(wasiyyahActions.deleteVersion).not.toHaveBeenCalled();

    await fireEvent.press(rowButton("common.delete") as never);
    await fireEvent.press(screen.getByRole("button", { name: "dialog-confirm" }));
    expect(wasiyyahActions.deleteVersion).toHaveBeenCalledWith("v1");
    expect(screen.queryByText(t("wasiyyah.versions.deleteTitle"))).toBeNull();
  });

  it("changes the review interval", async () => {
    setState({ versions: [RECENT] });
    await renderWithTheme(<WasiyyahOverview />);

    expect(
      screen.getByRole("radio", { name: t("wasiyyah.reviewInterval.months", { count: 12 }) }),
    ).toBeChecked();
    await fireEvent.press(
      screen.getByRole("radio", { name: t("wasiyyah.reviewInterval.months", { count: 6 }) }),
    );
    expect(wasiyyahActions.setReviewInterval).toHaveBeenCalledWith(6);
  });

  it("asks for a review once it is due, and marks it reviewed", async () => {
    setState({ versions: [OLDER] });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(t("wasiyyah.status.reviewDueNow"))).toBeTruthy();
    await fireEvent.press(button("wasiyyah.actions.markReviewed"));
    expect(wasiyyahActions.markReviewed).toHaveBeenCalledWith(mockDebts);
  });

  it("asks for a review when debts changed noticeably", async () => {
    setState({
      versions: [RECENT],
      settings: { reviewIntervalMonths: 12, debtsChangeNoticedOn: "2026-07-01" },
    });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.getByText(t("wasiyyah.status.debtsChanged"))).toBeTruthy();
    expect(screen.queryByText(t("wasiyyah.status.reviewDueNow"))).toBeNull();
    expect(button("wasiyyah.actions.markReviewed")).toBeTruthy();
  });

  it("shows no review date when the recorded review time is blank", async () => {
    setState({ versions: [RECENT], settings: { reviewIntervalMonths: 12, lastReviewedAt: "" } });
    await renderWithTheme(<WasiyyahOverview />);

    expect(screen.queryByText(/Next review/)).toBeNull();
    expect(screen.queryByText(t("wasiyyah.status.reviewDueNow"))).toBeNull();
    expect(queryButton("wasiyyah.actions.markReviewed")).toBeNull();
  });

  it("prefers continuing a draft over updating the saved version", async () => {
    setState({ versions: [RECENT], draft: data("Draft") });
    await renderWithTheme(<WasiyyahOverview />);

    expect(button("wasiyyah.actions.continue")).toBeTruthy();
    expect(queryButton("wasiyyah.actions.update")).toBeNull();
  });
});
