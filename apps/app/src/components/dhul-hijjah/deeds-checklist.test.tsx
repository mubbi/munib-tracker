import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { DhulHijjahDeedsChecklist } from "@/components/dhul-hijjah/deeds-checklist";
import { TvLayout } from "@/constants/tv-layout";
import i18n from "@/i18n";
import { dhulHijjahStore } from "@/stores/dhul-hijjah-store";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";
import { defined } from "@/test-support/assert";
import { DHUL_HIJJAH_1448 as DH } from "@/test-support/fixtures/seasonal";
import { lastCallArgs } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { restoreTrackerStore, seedTrackerStore } from "@/test-support/store";
import { flattenStyle } from "@/test-support/style";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);

const FAST = i18n.t("dhulHijjah.deeds.fast.title");
const fastBox = () => screen.getByRole("checkbox", { name: FAST });
const DAY8 = "2027-05-14";

beforeEach(async () => {
  await AsyncStorage.clear();
  await act(async () => {
    dhulHijjahStore.setState({ years: {}, isReady: true });
    voluntaryFastingStore.setState({ entries: {}, isReady: true });
  });
});
afterEach(resetPreferences);

describe("DhulHijjahDeedsChecklist — fast", () => {
  it("counts only a kept fast as done, not a merely intended one", async () => {
    voluntaryFastingStore.setState({
      entries: { [DAY8]: { status: "intended", updatedAt: "2027-05-13T20:00:00Z" } },
    });
    await renderWithTheme(
      <DhulHijjahDeedsChecklist year={DH.year} date={DAY8} hijriDay={8} excusedReason={null} />,
    );
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: false });

    await fireEvent.press(fastBox());
    await waitFor(() =>
      expect(voluntaryFastingStore.getState().entries[DAY8]?.status).toBe("fasted"),
    );
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: true });
  });

  it("shows the gentle reason when the fast is refused (nifas), instead of failing silently", async () => {
    await renderWithTheme(
      <DhulHijjahDeedsChecklist year={DH.year} date={DAY8} hijriDay={8} excusedReason={null} />,
    );
    await setPreferences({ activeExcusedReason: "nifas" });

    await fireEvent.press(fastBox());

    expect(await screen.findByText(i18n.t("voluntaryFasting.blocked.nifas"))).toBeTruthy();
    expect(voluntaryFastingStore.getState().entries[DAY8]).toBeUndefined();
  });

  it("drops the fast during nifas like hayd", async () => {
    await renderWithTheme(
      <DhulHijjahDeedsChecklist year={DH.year} date={DAY8} hijriDay={8} excusedReason="nifas" />,
    );
    expect(screen.queryByRole("checkbox", { name: FAST })).toBeNull();
  });

  it("on Arafah, this year's pilgrim gets the pilgrim note instead of the fast", async () => {
    await renderWithTheme(
      <DhulHijjahDeedsChecklist
        year={DH.year}
        date={DH.arafah}
        hijriDay={9}
        excusedReason={null}
      />,
    );
    expect(fastBox()).toBeTruthy();
    await setPreferences({
      voluntaryFasting: {
        enabledKinds: [],
        intentReminderTime: "21:00",
        suhoorAlarm: false,
        isPilgrimThisYear: true,
        pilgrimHijriYear: DH.year,
      },
    });
    expect(screen.queryByRole("checkbox", { name: FAST })).toBeNull();
    expect(screen.getByText(i18n.t("voluntaryFasting.reason.pilgrimArafah"))).toBeTruthy();
  });
});

const renderDay8 = (excusedReason: "hayd" | null = null) =>
  renderWithTheme(
    <DhulHijjahDeedsChecklist
      year={DH.year}
      date={DAY8}
      hijriDay={8}
      excusedReason={excusedReason}
    />,
  );

/** The Undo action of the latest toast shown. */
function lastToastUndo(): () => void {
  const options = lastCallArgs(mockToast.show)[1] as { action?: { onPress: () => void } };
  return defined(options.action, "toast Undo action").onPress;
}

describe("DhulHijjahDeedsChecklist — fast with Undo", () => {
  beforeEach(() => {
    resetToastMock();
  });

  it("clears a kept fast with an info toast, and Undo restores it", async () => {
    voluntaryFastingStore.setState({
      entries: { [DAY8]: { status: "fasted", updatedAt: "2027-05-13T20:00:00Z" } },
    });
    await renderDay8();
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: true });

    await fireEvent.press(fastBox());
    await waitFor(() => expect(mockToast.show).toHaveBeenCalledTimes(1));
    expect(mockToast.show).toHaveBeenCalledWith(
      i18n.t("voluntaryFasting.toast.cleared"),
      expect.objectContaining({ type: "info" }),
    );
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: false });

    await act(async () => {
      lastToastUndo()();
    });
    await waitFor(() =>
      expect(voluntaryFastingStore.getState().entries[DAY8]?.status).toBe("fasted"),
    );
  });

  it("logs a new fast with a success toast, and Undo clears it again", async () => {
    await renderDay8();
    await fireEvent.press(fastBox());
    await waitFor(() =>
      expect(mockToast.show).toHaveBeenCalledWith(
        i18n.t("voluntaryFasting.toast.fasted"),
        expect.objectContaining({ type: "success" }),
      ),
    );
    await act(async () => {
      lastToastUndo()();
    });
    await waitFor(() =>
      expect(fastBox().props.accessibilityState).toMatchObject({ checked: false }),
    );
  });
});

describe("DhulHijjahDeedsChecklist — other deeds", () => {
  beforeEach(() => {
    resetExpoRouterMock();
  });
  // The checklist is still mounted here (RNTL unmounts after this afterEach).
  afterEach(async () => {
    await act(async () => restoreTrackerStore());
  });

  it("ticks Qur'an, sadaqah and qiyam for the day", async () => {
    await renderDay8();
    expect(screen.getByText("0/5")).toBeTruthy();
    for (const deed of ["quran", "sadaqah", "qiyam"]) {
      await fireEvent.press(
        screen.getByRole("checkbox", { name: i18n.t(`dhulHijjah.deeds.${deed}.title`) }),
      );
    }
    await waitFor(() => expect(screen.getByText("3/5")).toBeTruthy());
    expect(dhulHijjahStore.getState().years[String(DH.year)]?.dailyChecks).toEqual({
      [`quran::${DAY8}`]: true,
      [`sadaqah::${DAY8}`]: true,
      [`qiyam::${DAY8}`]: true,
    });
  });

  it("derives the zikr deed from the three counters (capped at the target)", async () => {
    await seedTrackerStore({
      zikrCounts: {
        "dhul_hijjah-takbir": 120,
        "dhul_hijjah-tahlil": 100,
        "dhul_hijjah-tahmid": 100,
      },
    });
    await renderDay8();
    const zikrBox = screen.getByRole("checkbox", {
      name: i18n.t("dhulHijjah.deeds.zikr.title"),
    });
    expect(zikrBox.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    expect(screen.getAllByText("100/100")).toHaveLength(3);
  });

  it("leaves the zikr deed undone while a counter is short", async () => {
    await seedTrackerStore({ zikrCounts: { "dhul_hijjah-takbir": 40 } });
    await renderDay8();
    expect(
      screen.getByRole("checkbox", { name: i18n.t("dhulHijjah.deeds.zikr.title") }).props
        .accessibilityState,
    ).toMatchObject({ checked: false });
    expect(screen.getByText("40/100")).toBeTruthy();
  });

  it("opens each counter's tasbeeh", async () => {
    await renderDay8();
    await fireEvent.press(
      screen.getByLabelText(
        i18n.t("dhulHijjah.zikr.counterA11y", {
          label: i18n.t("dhulHijjah.zikr.tahlil"),
          value: 0,
          target: 100,
        }),
      ),
    );
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/tasbeeh/[zikrId]",
      params: { zikrId: "dhul_hijjah-tahlil" },
    });
  });

  it.each([
    ["fast", `/fasting?date=${DAY8}`],
    ["quran", "/quran"],
    ["sadaqah", "/sadaqah"],
  ])("links the %s deed to its screen", async (deed, href) => {
    await renderDay8();
    await fireEvent.press(
      screen.getByLabelText(
        i18n.t("dhulHijjah.deeds.openA11y", { title: i18n.t(`dhulHijjah.deeds.${deed}.title`) }),
      ),
    );
    expect(mockRouter.push).toHaveBeenCalledWith(href);
  });

  it("has no link for qiyam", async () => {
    await renderDay8();
    expect(
      screen.queryByLabelText(
        i18n.t("dhulHijjah.deeds.openA11y", { title: i18n.t("dhulHijjah.deeds.qiyam.title") }),
      ),
    ).toBeNull();
  });

  it("drops the fast and explains why during hayd", async () => {
    await renderDay8("hayd");
    expect(screen.queryByRole("checkbox", { name: FAST })).toBeNull();
    expect(screen.getByText(i18n.t("dhulHijjah.deeds.excusedNote"))).toBeTruthy();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("gives every deed and counter a TV-sized focus target", async () => {
      await renderDay8();
      expect(flattenStyle(fastBox().props.style).minHeight).toBe(TvLayout.minFocusTarget);
      const counter = screen.getByLabelText(
        i18n.t("dhulHijjah.zikr.counterA11y", {
          label: i18n.t("dhulHijjah.zikr.takbir"),
          value: 0,
          target: 100,
        }),
      );
      expect(flattenStyle(counter.props.style).minHeight).toBe(TvLayout.minFocusTarget);
    });
  });
});
