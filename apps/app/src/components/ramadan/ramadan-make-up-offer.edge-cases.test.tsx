import { act, screen, waitFor } from "@testing-library/react-native";

import { RamadanMakeUpOffer } from "@/components/ramadan/ramadan-make-up-offer";
import { PrayerRepository } from "@/db";
import { toursStore } from "@/stores/tours-store";
import { deferred } from "@/test-support/async";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

jest.mock("@/db", () => ({
  PrayerRepository: { getAll: jest.fn(async () => []) },
  QazaRepository: { getRoza: jest.fn(async () => ({ remaining: 0, completed: 0 })) },
}));

jest.mock("@/stores/tracker-store", () => ({
  useTrackerActions: () => ({ addRoza: jest.fn(async () => undefined) }),
}));

let mockGuideMissing = false;
jest.mock("@/lib/fidyah-guide", () => {
  const actual = jest.requireActual("@/lib/fidyah-guide");
  return {
    ...actual,
    getFidyahGuideTopic: (id: string) =>
      mockGuideMissing ? undefined : actual.getFidyahGuideTopic(id),
  };
});

const DATES = ["2026-02-18", "2026-02-19", "2026-02-20", "2026-02-21"];
const TODAY = "2026-02-21";

async function renderOffer(
  fastStatus: Record<string, string>,
  ramadanDates: readonly string[] = DATES,
) {
  await act(async () => {
    toursStore.setState({ seen: [], isReady: true });
  });
  return await renderWithTheme(
    <RamadanMakeUpOffer
      hijriYear={1447}
      ramadanDates={ramadanDates}
      fastStatus={fastStatus}
      today={TODAY}
    />,
  );
}

const DAYS = /Days to make up from this Ramadan: (\d+)/;

describe("RamadanMakeUpOffer edge cases", () => {
  const onPlatform = usePlatformSwitch();

  beforeEach(() => {
    resetExpoRouterMock();
    mockGuideMissing = false;
    jest.mocked(PrayerRepository.getAll).mockReset();
    jest.mocked(PrayerRepository.getAll).mockResolvedValue([]);
  });

  it("skips the salah-log lookup when there are no Ramadan dates", async () => {
    await renderOffer({}, []);
    expect(PrayerRepository.getAll).not.toHaveBeenCalled();
    expect(screen.queryByText(DAYS)).toBeNull();
  });

  it("counts only hayd / nifas logs inside this Ramadan", async () => {
    jest
      .mocked(PrayerRepository.getAll)
      .mockResolvedValue([
        buildPrayerLog({ date: "2026-02-10", isExcused: true, excusedReason: "hayd" }),
        buildPrayerLog({ date: "2026-03-30", isExcused: true, excusedReason: "nifas" }),
        buildPrayerLog({ date: "2026-02-19", isExcused: true, excusedReason: "travel" }),
        buildPrayerLog({ date: "2026-02-20", isExcused: false }),
        buildPrayerLog({ date: "2026-02-21", isExcused: true, excusedReason: "nifas" }),
      ]);
    await renderOffer({});
    await waitFor(() =>
      expect(screen.getByText(/Days to make up from this Ramadan: 1/)).toBeTruthy(),
    );
  });

  it("falls back to the fasting log when the salah logs can't be read", async () => {
    jest.mocked(PrayerRepository.getAll).mockRejectedValue(new Error("db closed"));
    await renderOffer({ "2026-02-18": "exempt" });
    await waitFor(() =>
      expect(screen.getByText(/Days to make up from this Ramadan: 1/)).toBeTruthy(),
    );
  });

  it("ignores salah logs that arrive after unmount", async () => {
    const pending = deferred<Awaited<ReturnType<typeof PrayerRepository.getAll>>>();
    jest.mocked(PrayerRepository.getAll).mockReturnValue(pending.promise);
    const errorSpy = jest.spyOn(console, "error");
    const { unmount } = await renderOffer({ "2026-02-18": "exempt" });
    await unmount();
    await act(async () => {
      pending.resolve([
        buildPrayerLog({ date: "2026-02-20", isExcused: true, excusedReason: "hayd" }),
      ]);
      await pending.promise;
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("drops the guide lines and topic links when the guide topics are unavailable", async () => {
    mockGuideMissing = true;
    await renderOffer({ "2026-02-18": "exempt", "2026-02-19": "missed" });
    expect(screen.getByText("Make them up (Qaza)")).toBeTruthy();
    expect(
      screen.queryByText(
        "If you can still make the days up by fasting later, plan qaza — not fidyah.",
      ),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Open the fidyah helper" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Who typically pays fidyah?" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open the kaffarah helper" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Kaffarah for deliberately breaking the fast" }),
    ).toBeNull();
  });

  it("hides the finance calculators and sadaqah link on TV but keeps the guide topics", async () => {
    onPlatform({ isTV: true });
    await renderOffer({ "2026-02-18": "exempt", "2026-02-19": "missed" });
    expect(screen.getByText("Pay fidyah instead")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open the fidyah helper" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open the kaffarah helper" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Give voluntary sadaqah as an extra good deed" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Who typically pays fidyah?" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Kaffarah for deliberately breaking the fast" }),
    ).toBeTruthy();
  });
});
