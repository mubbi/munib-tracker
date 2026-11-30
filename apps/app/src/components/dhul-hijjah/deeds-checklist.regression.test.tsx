import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import { DhulHijjahDeedsChecklist } from "@/components/dhul-hijjah/deeds-checklist";
import i18n from "@/i18n";
import * as fasting from "@/lib/voluntary-fasting";
import { dhulHijjahStore } from "@/stores/dhul-hijjah-store";
import { voluntaryFastingStore } from "@/stores/voluntary-fasting-store";
import { DHUL_HIJJAH_1448 as DH } from "@/test-support/fixtures/seasonal";
import { mockToast, resetToastMock } from "@/test-support/mocks/toast-provider";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock("@/lib/voluntary-fasting", () => {
  const actual = jest.requireActual("@/lib/voluntary-fasting");
  return { ...actual, markFast: jest.fn(actual.markFast), clearFast: jest.fn(actual.clearFast) };
});

const mockedFasting = fasting as jest.Mocked<typeof fasting>;
const FAST = i18n.t("dhulHijjah.deeds.fast.title");
const DAY8 = "2027-05-14";
const fastBox = () => screen.getByRole("checkbox", { name: FAST });

beforeEach(async () => {
  resetToastMock();
  await AsyncStorage.clear();
  await act(async () => {
    dhulHijjahStore.setState({ years: {}, isReady: true });
    voluntaryFastingStore.setState({ entries: {}, isReady: true });
  });
});

const renderDay8 = () =>
  renderWithTheme(
    <DhulHijjahDeedsChecklist year={DH.year} date={DAY8} hijriDay={8} excusedReason={null} />,
  );

/**
 * Regression: a storage failure while logging or clearing the fast was
 * rethrown inside a `void`-ed promise chain — an unhandled rejection with no
 * feedback. It now shows the shared "Couldn't save" toast, like other
 * private-record actions (useRecordAction).
 */
describe("DhulHijjahDeedsChecklist — fast save failures", () => {
  it("shows Couldn't save when logging the fast fails", async () => {
    mockedFasting.markFast.mockRejectedValueOnce(new Error("disk full"));
    await renderDay8();
    await fireEvent.press(fastBox());
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(i18n.t("common.saveFailed")));
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.queryByText(i18n.t("voluntaryFasting.blocked.nifas"))).toBeNull();
  });

  it("shows Couldn't save when clearing a kept fast fails", async () => {
    voluntaryFastingStore.setState({
      entries: { [DAY8]: { status: "fasted", updatedAt: "2027-05-13T20:00:00Z" } },
    });
    mockedFasting.clearFast.mockRejectedValueOnce(new Error("key store locked"));
    await renderDay8();
    await fireEvent.press(fastBox());
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(i18n.t("common.saveFailed")));
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(fastBox().props.accessibilityState).toMatchObject({ checked: true });
  });
});
