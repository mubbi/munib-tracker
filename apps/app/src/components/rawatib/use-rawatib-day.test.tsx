import type { ObligatoryPrayer, PrayerLog, PrayerStatus } from "@munib-tracker/shared/types";
import type { RawatibConfig, RawatibDayTimes } from "@munib-tracker/shared/utils";
import { resolveRawatibConfig } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { Text, View } from "react-native";

import { useRawatibDay } from "@/components/rawatib/use-rawatib-day";
import { PrayerRepository } from "@/db";
import { startRawatib, updateRawatibPreferences } from "@/lib/rawatib";
import { requestRawatibNudgeReschedule } from "@/lib/rawatib-nudge";
import { trackerStore } from "@/stores/tracker-store";
import { deferred } from "@/test-support/async";
import { buildPrayerLog } from "@/test-support/fixtures/prayer";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

const at = (hhmm: string, day = "2026-03-10") => new Date(`${day}T${hhmm}:00Z`);
const TIMES: RawatibDayTimes = {
  fajr: at("05:00"),
  sunrise: at("06:30"),
  dhuhr: at("12:30"),
  asr: at("15:45"),
  maghrib: at("18:10"),
  isha: at("19:40"),
  nextFajr: at("04:58", "2026-03-11"),
};

const mockState: { config: RawatibConfig; times: RawatibDayTimes | null; now: Date } = {
  config: resolveRawatibConfig({ madhhab: "hanafi" }),
  times: null,
  now: at("13:00"),
};

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/fiqh/madhhab-note", () => {
  const { Text: MockText } = require("react-native");
  return { MadhhabNote: ({ id }: { id: string }) => <MockText>{`note:${id}`}</MockText> };
});
jest.mock("@/lib/rawatib-nudge", () => ({ requestRawatibNudgeReschedule: jest.fn() }));
jest.mock("@/hooks/use-now", () => ({ useNow: () => mockState.now }));
jest.mock("@/hooks/use-rawatib", () => ({
  ...jest.requireActual("@/hooks/use-rawatib"),
  useRawatibConfig: () => mockState.config,
}));
jest.mock("@/lib/rawatib", () => ({
  ...jest.requireActual("@/lib/rawatib"),
  rawatibDayTimes: () => mockState.times,
  startRawatib: jest.fn(async () => undefined),
  updateRawatibPreferences: jest.fn(async () => undefined),
}));

const DATE = "2026-03-10";
const OTHER_DATE = "2026-03-09";
const FARDS: readonly ObligatoryPrayer[] = ["fajr", "dhuhr", "asr", "maghrib", "isha"];
// Stable default: a fresh map each render would clear the overrides in a loop.
const NO_STATUS: Record<string, PrayerStatus | undefined> = {};

type HarnessProps = {
  date?: string;
  isToday?: boolean;
  status?: Record<string, PrayerStatus | undefined>;
  excusedReason?: string | null;
  label?: boolean;
};

function Harness({
  date = DATE,
  isToday = true,
  status = NO_STATUS,
  excusedReason = null,
  label,
}: HarnessProps) {
  const day = useRawatibDay({ date, isToday, status, excusedReason });
  return (
    <View>
      <Text testID="active">{String(day.active)}</Text>
      {FARDS.map((fard) => (
        <View key={fard}>{day.chipsFor(fard, label === undefined ? undefined : { label })}</View>
      ))}
      {day.summary}
      {day.sheet}
    </View>
  );
}

const log = (overrides: Partial<PrayerLog>) => buildPrayerLog({ date: OTHER_DATE, ...overrides });
const chip = (id: string) => screen.getByTestId(`rawatib-chip-${id}`);

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

let setRawatib: jest.SpyInstance;
let getByDate: jest.SpyInstance;

beforeEach(() => {
  resetExpoRouterMock();
  mockState.config = resolveRawatibConfig({ madhhab: "hanafi" });
  mockState.times = null;
  mockState.now = at("13:00");
  jest.mocked(requestRawatibNudgeReschedule).mockClear();
  jest.mocked(updateRawatibPreferences).mockClear();
  jest.mocked(startRawatib).mockClear();
  setRawatib = jest
    .spyOn(trackerStore.getState(), "setRawatibOnDate")
    .mockImplementation(async () => undefined);
  getByDate = jest.spyOn(PrayerRepository, "getByDate").mockResolvedValue([]);
});

afterEach(() => {
  setRawatib.mockRestore();
  getByDate.mockRestore();
});

describe("useRawatibDay — past days", () => {
  it("reads the logged rak'at and late flags for a calendar day", async () => {
    getByDate.mockResolvedValue([
      log({ prayerId: "dhuhr_before", status: "completed", rakahs: 2 }),
      log({ prayerId: "fajr_before", status: "completed", late: true }),
      // Ignored: a fard log with rak'at, and a late flag on a row that isn't completed.
      log({ prayerId: "fajr", status: "completed", rakahs: 4, late: true }),
      log({ prayerId: "isha_after", status: "pending", late: true }),
    ]);
    await renderWithTheme(
      <Harness
        date={OTHER_DATE}
        isToday={false}
        status={{ dhuhr_before: "completed", fajr_before: "completed" }}
      />,
    );
    await flush();

    expect(getByDate).toHaveBeenCalledWith(OTHER_DATE);
    expect(chip("dhuhr_before").props.accessibilityLabel).toMatch(/2 rakahs/);
    expect(chip("fajr_before").props.accessibilityLabel).toMatch(/Made up late/);
    expect(screen.getByText("note:rawatib.fajrMakeup")).toBeTruthy();
  });

  it("ignores a stale load that resolves after the date changed", async () => {
    const stale = deferred<PrayerLog[]>();
    getByDate.mockImplementation(async (date: string) =>
      date === OTHER_DATE ? stale.promise : [],
    );
    const status = { fajr_before: "completed" as const, dhuhr_before: "completed" as const };
    const view = await renderWithTheme(
      <Harness date={OTHER_DATE} isToday={false} status={status} />,
    );
    await view.rerender(<Harness date="2026-03-08" isToday={false} status={status} />);

    await act(async () => {
      stale.resolve([
        log({ prayerId: "dhuhr_before", status: "completed", rakahs: 2 }),
        log({ prayerId: "fajr_before", status: "completed", late: true }),
      ]);
      await stale.promise;
    });

    expect(chip("dhuhr_before").props.accessibilityLabel).toMatch(/4 rakahs/);
    expect(chip("fajr_before").props.accessibilityLabel).not.toMatch(/Made up late/);
    expect(screen.queryByText("note:rawatib.fajrMakeup")).toBeNull();
  });

  it("logs a past day's row without a late flag or a nudge reschedule", async () => {
    await renderWithTheme(<Harness date={OTHER_DATE} isToday={false} />);
    await fireEvent.press(chip("isha_after"));
    await flush();

    expect(setRawatib).toHaveBeenCalledWith(OTHER_DATE, "isha_after", true, {
      rakahs: 2,
      late: undefined,
    });
    expect(chip("isha_after").props.accessibilityState).toMatchObject({ checked: true });
    expect(requestRawatibNudgeReschedule).not.toHaveBeenCalled();
  });

  it("does not ask for a nudge reschedule when a past day's fard changes", async () => {
    const view = await renderWithTheme(<Harness date={OTHER_DATE} isToday={false} />);
    await view.rerender(
      <Harness date={OTHER_DATE} isToday={false} status={{ fajr: "completed" }} />,
    );
    await flush();
    expect(requestRawatibNudgeReschedule).not.toHaveBeenCalled();
  });
});

describe("useRawatibDay — today", () => {
  it("asks for a nudge reschedule when a fard is marked, not on first render", async () => {
    const view = await renderWithTheme(<Harness />);
    expect(requestRawatibNudgeReschedule).not.toHaveBeenCalled();

    await view.rerender(<Harness status={{ fajr: "completed" }} />);
    expect(requestRawatibNudgeReschedule).toHaveBeenCalledTimes(1);

    // Same fard key again → no second request.
    await view.rerender(<Harness status={{ fajr: "completed" }} />);
    expect(requestRawatibNudgeReschedule).toHaveBeenCalledTimes(1);
  });

  it("un-logs a completed row and reschedules the nudge once the write lands", async () => {
    await renderWithTheme(<Harness status={{ dhuhr_after: "completed" }} />);
    await fireEvent.press(chip("dhuhr_after"));
    await flush();

    expect(setRawatib).toHaveBeenCalledWith(DATE, "dhuhr_after", false, {
      rakahs: 2,
      late: undefined,
    });
    expect(chip("dhuhr_after").props.accessibilityState).toMatchObject({ checked: false });
    expect(requestRawatibNudgeReschedule).toHaveBeenCalled();
  });

  it("flags the Fajr sunnah as late when it is due after sunrise today", async () => {
    mockState.times = TIMES;
    mockState.now = at("08:00");
    await renderWithTheme(<Harness />);

    expect(screen.getByText("note:rawatib.fajrMakeup")).toBeTruthy();
    await fireEvent.press(chip("fajr_before"));
    expect(setRawatib).toHaveBeenCalledWith(DATE, "fajr_before", true, { rakahs: 2, late: true });
  });

  it("marks every row optional while unwell", async () => {
    await renderWithTheme(<Harness excusedReason="sick" />);
    expect(chip("dhuhr_after").props.accessibilityLabel).toMatch(/Optional while unwell/);
    expect(chip("fajr_before").props.accessibilityLabel).toMatch(/Optional while unwell/);
  });

  it("marks travel's optional rows but keeps the Sunnah before Fajr", async () => {
    await renderWithTheme(<Harness excusedReason="travel" />);
    expect(chip("dhuhr_after").props.accessibilityLabel).toMatch(/Optional/);
    expect(chip("fajr_before").props.accessibilityLabel).not.toMatch(/Optional/);
  });

  it("drops the leading Sunnah label when asked", async () => {
    await renderWithTheme(<Harness label={false} />);
    expect(screen.getByTestId("rawatib-chips-dhuhr")).toBeTruthy();
    expect(screen.queryByText("Sunnah")).toBeNull();
  });

  it("keeps the leading Sunnah label by default", async () => {
    await renderWithTheme(<Harness label />);
    expect(screen.getAllByText("Sunnah").length).toBeGreaterThan(0);
  });

  it("turns the rawatib off from the first-run question", async () => {
    mockState.config = resolveRawatibConfig({});
    await renderWithTheme(<Harness />);

    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(updateRawatibPreferences).toHaveBeenCalledWith(mockState.config, { enabled: false });
  });

  it("starts the chosen preset from the first-run question", async () => {
    mockState.config = resolveRawatibConfig({});
    await renderWithTheme(<Harness />);

    await fireEvent.press(screen.getByRole("button", { name: "12 rakahs" }));
    expect(startRawatib).toHaveBeenCalledWith(12);
    expect(updateRawatibPreferences).not.toHaveBeenCalled();
  });

  it("opens the hub from the progress footer", async () => {
    await renderWithTheme(<Harness />);
    await fireEvent.press(screen.getByTestId("rawatib-summary"));
    expect(mockRouter.push).toHaveBeenCalledWith("/rawatib");
  });

  it("hides chips and summary on a hayd day", async () => {
    await renderWithTheme(<Harness excusedReason="hayd" />);
    expect(screen.getByTestId("active").props.children).toBe("false");
    expect(screen.queryByTestId("rawatib-chips-dhuhr")).toBeNull();
    expect(screen.queryByTestId("rawatib-summary")).toBeNull();
  });

  it("renders no chips and no summary while the rawatib are off", async () => {
    mockState.config = { ...resolveRawatibConfig({ madhhab: "hanafi" }), enabled: false };
    await renderWithTheme(<Harness />);

    expect(screen.getByTestId("active").props.children).toBe("false");
    expect(screen.queryByTestId("rawatib-chips-dhuhr")).toBeNull();
    expect(screen.queryByTestId("rawatib-summary")).toBeNull();
    expect(screen.queryByTestId("rawatib-first-run")).toBeNull();
  });

  it("logs the sheet's choice even after the row left the config", async () => {
    const view = await renderWithTheme(<Harness />);
    await fireEvent.press(screen.getByTestId("rawatib-rakahs-dhuhr_before"));
    expect(screen.getByRole("radio", { name: "4 rakahs" }).props.accessibilityState).toMatchObject({
      checked: true,
    });

    mockState.config = { ...mockState.config, ids: [] };
    await view.rerender(<Harness />);
    await fireEvent.press(screen.getByRole("radio", { name: "2 rakahs" }));
    await flush();

    expect(setRawatib).toHaveBeenCalledWith(DATE, "dhuhr_before", true, {
      rakahs: 2,
      late: false,
    });
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("closes the 2 | 4 sheet without logging", async () => {
    await renderWithTheme(<Harness />);
    await fireEvent.press(screen.getByTestId("rawatib-rakahs-dhuhr_before"));
    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(setRawatib).not.toHaveBeenCalled();
  });
});
