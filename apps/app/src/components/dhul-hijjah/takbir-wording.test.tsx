import { MADHHAB_RULES } from "@munib-tracker/shared/fiqh";
import type { ZikrItem } from "@munib-tracker/shared/types";
import { screen, waitFor } from "@testing-library/react-native";

import { TakbirWording } from "@/components/dhul-hijjah/takbir-wording";
import i18n from "@/i18n";
import * as zikr from "@/lib/zikr";
import { deferred } from "@/test-support/async";
import { renderWithTheme } from "@/test-support/render";

const REST = i18n.t("dhulHijjah.tashriq.wordingRest");
const QUIETLY = i18n.t("dhulHijjah.tashriq.womenQuietly");

afterEach(() => {
  jest.restoreAllMocks();
});

describe("TakbirWording", () => {
  it("renders the bundled takbir with the school's opening count", async () => {
    await renderWithTheme(<TakbirWording rules={MADHHAB_RULES.hanafi} />);
    const takbir = zikr.getZikrById("after_prayer-takbir");
    await waitFor(() => expect(screen.getByText(String(takbir?.arabic))).toBeTruthy());
    expect(
      screen.getByText(
        i18n.t("dhulHijjah.tashriq.openingCount", {
          number: MADHHAB_RULES.hanafi.takbirTashriq.openingTakbirs,
        }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(REST)).toBeTruthy();
    expect(screen.getByText(QUIETLY)).toBeTruthy();
  });

  it("says the schools differ when no school is chosen", async () => {
    await renderWithTheme(<TakbirWording rules={null} />);
    await waitFor(() =>
      expect(screen.getByText(i18n.t("dhulHijjah.tashriq.openingAllViews"))).toBeTruthy(),
    );
  });

  it("keeps only the described wording when the adhkar chunk fails to load", async () => {
    jest.spyOn(zikr, "ensureZikrCorpus").mockRejectedValueOnce(new Error("offline"));
    await renderWithTheme(<TakbirWording rules={null} />);
    expect(screen.getByText(REST)).toBeTruthy();
    expect(screen.queryByText(i18n.t("dhulHijjah.tashriq.openingAllViews"))).toBeNull();
  });

  it("ignores a load that finishes after the card is gone", async () => {
    const load = deferred<ZikrItem[]>();
    const spy = jest.spyOn(zikr, "ensureZikrCorpus").mockReturnValueOnce(load.promise);
    const view = await renderWithTheme(<TakbirWording rules={null} />);
    expect(screen.getByText(REST)).toBeTruthy();
    expect(screen.queryByText(i18n.t("dhulHijjah.tashriq.openingAllViews"))).toBeNull();
    await view.unmount();
    load.resolve([]);
    await load.promise;
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
