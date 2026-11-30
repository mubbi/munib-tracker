import { fireEvent, screen } from "@testing-library/react-native";
import { classifyDate, headlineKind } from "@/lib/voluntary-fasting";
import { buildFastingContext } from "@/lib/voluntary-fasting/context";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";
import { firstDateWhere } from "@/test-support/dates";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import {
  VOLUNTARY_FASTING_HOME_MODULE,
  VoluntaryFastGoalReminder,
} from "./voluntary-fast-goal-reminder";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

const ctx = buildFastingContext({});
const kindsOf = (date: string) => classifyDate(date, ctx);

/** A recommended Monday that isn't also a White Day / special day (headline = monday). */
const MONDAY = firstDateWhere((d) => {
  const day = kindsOf(d);
  return day.ruling === "recommended" && headlineKind(day.kinds) === "monday";
}, "2026-11-01");
/** A White Day (its own reminder covers it). */
const WHITE_DAY = firstDateWhere((d) => {
  const day = kindsOf(d);
  return day.ruling === "recommended" && headlineKind(day.kinds) === "white_day";
}, "2026-11-01");
/** An ordinary day with no followed kind. */
const PLAIN_DAY = firstDateWhere((d) => kindsOf(d).kinds.length === 0, "2026-11-01");

function atNoon(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  jest.useFakeTimers({ now: new Date(y, m - 1, d, 12, 0, 0), doNotFake: ["nextTick"] });
}

/**
 * The theme provider re-hydrates preferences from storage on mount, so prefs are
 * seeded after the first render (the hook re-renders from the store).
 */
async function renderReminder(prefs?: Parameters<typeof setPreferences>[0]) {
  await renderWithTheme(<VoluntaryFastGoalReminder />);
  if (prefs) await setPreferences(prefs);
}

beforeEach(() => {
  resetExpoRouterMock();
  voluntaryFastingStore.setState({ entries: {}, isReady: true, loadError: null });
});
afterEach(async () => {
  jest.useRealTimers();
  await resetPreferences();
});

describe("VoluntaryFastGoalReminder", () => {
  it("on a followed Monday: shows the goal banner and opens the fasting hub for today", async () => {
    atNoon(MONDAY);
    await renderReminder();
    expect(screen.getByText("Today: Monday")).toBeTruthy();
    expect(screen.getByText("A recommended fast day. Tap to log or plan it.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Today is Monday. Open voluntary fasting"));
    expect(mockRouter.push).toHaveBeenCalledWith(`/fasting?date=${MONDAY}`);
  });

  it("is hidden when the home module is turned off", async () => {
    atNoon(MONDAY);
    await renderReminder({ hiddenHomeModules: [VOLUNTARY_FASTING_HOME_MODULE] });
    expect(screen.queryByText("Today: Monday")).toBeNull();
  });

  it("is hidden during an excused period", async () => {
    atNoon(MONDAY);
    await renderReminder({ activeExcusedReason: "sick" });
    expect(screen.queryByText("Today: Monday")).toBeNull();
  });

  it("is hidden once today is logged", async () => {
    atNoon(MONDAY);
    voluntaryFastingStore.setState({
      entries: { [MONDAY]: { status: "intended", updatedAt: "2026-11-01T00:00:00.000Z" } },
    });
    await renderReminder();
    expect(screen.queryByText("Today: Monday")).toBeNull();
  });

  it("is hidden when the user doesn't follow Monday fasts", async () => {
    atNoon(MONDAY);
    await renderReminder({
      voluntaryFasting: {
        enabledKinds: ["thursday"],
        dawudMode: null,
        intentReminderTime: "21:00",
        suhoorAlarm: false,
        isPilgrimThisYear: false,
        pilgrimHijriYear: null,
      },
    });
    expect(screen.queryByText("Today: Monday")).toBeNull();
  });

  it("is hidden on an ordinary day", async () => {
    atNoon(PLAIN_DAY);
    await renderReminder();
    expect(screen.queryByText(/^Today: /)).toBeNull();
  });

  it("is hidden on a White Day (the White Days reminder covers it)", async () => {
    atNoon(WHITE_DAY);
    await renderReminder();
    expect(screen.queryByText(/^Today: /)).toBeNull();
  });
});
