import { defaultAccentColorId } from "@munib-tracker/theme/accents";
import { fireEvent, screen, within } from "@testing-library/react-native";

import {
  FiqhAdvancedEditor,
  FiqhWhereAppliesEditor,
  MadhhabEditor,
} from "@/components/settings/editors/fiqh-editors";
import { DEFAULT_COLOR_MODE } from "@/lib/boot/cold-start";
import {
  initialCustomValue,
  schoolDefaultFor,
  setFiqhCustomValue,
  setFiqhOverride,
  whereThisApplies,
} from "@/lib/settings/fiqh-settings";
import { preferencesStore } from "@/stores/preferences-store";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

type Offer = { school: string; asr: string } | null;

const mockChooser = {
  choose: jest.fn(async (_choice: unknown) => undefined),
  offer: null as Offer,
  acceptOffer: jest.fn(async () => undefined),
  declineOffer: jest.fn(),
};

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/components/fiqh/madhhab-chooser", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    useMadhhabChooser: () => mockChooser,
    AsrOfferCard: (props: {
      offer: { school: string };
      currentAsr: string;
      onAccept: () => void;
      onDecline: () => void;
    }) => (
      <View>
        <Text>{`asr-offer:${props.offer.school}:${props.currentAsr}`}</Text>
        <Pressable testID="asr-accept" onPress={props.onAccept} />
        <Pressable testID="asr-decline" onPress={props.onDecline} />
      </View>
    ),
  };
});
jest.mock("@/components/fiqh/madhhab-picker", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    MadhhabPicker: (props: { value: unknown; onChange: (v: unknown) => void }) => (
      <View>
        <Text>{`picker:${String(props.value)}`}</Text>
        <Pressable testID="pick-shafii" onPress={() => props.onChange("shafii")} />
      </View>
    ),
  };
});
jest.mock("@/components/settings/stepper-row", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    StepperRow: (props: {
      title: string;
      value: number;
      format: (v: number) => string;
      onChange: (v: number) => void;
    }) => (
      <View testID={`stepper-${props.title}`}>
        <Text>{`${props.title}: ${props.format(props.value)}`}</Text>
        <Pressable
          testID={`stepper-inc-${props.title}`}
          onPress={() => props.onChange(props.value + 1)}
        />
      </View>
    ),
  };
});
jest.mock("@/lib/settings/fiqh-settings", () => ({
  ...jest.requireActual("@/lib/settings/fiqh-settings"),
  setFiqhCustomValue: jest.fn(async () => undefined),
  setFiqhOverride: jest.fn(async () => undefined),
}));

/**
 * Seeds prefs with the theme the provider resolves, so its one-time theme write-back
 * (which re-reads the whole blob from storage) never replaces the seeded values mid-test.
 */
function seedPrefs(overrides: Parameters<typeof setPreferences>[0]) {
  return setPreferences({
    colorMode: DEFAULT_COLOR_MODE,
    accentColorId: defaultAccentColorId,
    customAccent: "",
    ...overrides,
  });
}

beforeEach(async () => {
  resetExpoRouterMock();
  mockChooser.offer = null;
  mockChooser.choose.mockClear();
  mockChooser.acceptOffer.mockClear();
  mockChooser.declineOffer.mockClear();
  jest.mocked(setFiqhCustomValue).mockClear();
  jest.mocked(setFiqhOverride).mockClear();
  // Mark prefs hydrated so the theme provider's startup load can't overwrite the seeded values.
  preferencesStore.setState({ isReady: true });
  await seedPrefs({ madhhab: "hanafi" });
});

afterEach(() => resetPreferences());

describe("MadhhabEditor", () => {
  it("passes the saved madhhab to the picker and saves a new pick", async () => {
    await renderWithTheme(<MadhhabEditor />);

    expect(screen.getByText("picker:hanafi")).toBeTruthy();
    expect(screen.queryByText(/^asr-offer/)).toBeNull();
    await fireEvent.press(screen.getByTestId("pick-shafii"));
    expect(mockChooser.choose).toHaveBeenCalledWith("shafii");
  });

  it("shows the school's Asr offer and forwards accept / decline", async () => {
    mockChooser.offer = { school: "hanafi", asr: "hanafi" };
    await renderWithTheme(<MadhhabEditor />);

    expect(screen.getByText(/^asr-offer:hanafi:/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("asr-accept"));
    expect(mockChooser.acceptOffer).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("asr-decline"));
    expect(mockChooser.declineOffer).toHaveBeenCalled();
  });
});

describe("FiqhAdvancedEditor — per-area schools", () => {
  it("labels each area's override", async () => {
    await seedPrefs({ madhhab: "hanafi", madhhabOverrides: { salah: "shafii", fasting: null } });
    await renderWithTheme(<FiqhAdvancedEditor />);

    expect(screen.getByRole("button", { name: "Salah, Shafi'i" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fasting, All views" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zakat, Follow my madhhab" })).toBeTruthy();
  });

  it("picks a school for one area from the sheet", async () => {
    await renderWithTheme(<FiqhAdvancedEditor />);
    await fireEvent.press(screen.getByRole("button", { name: "Travel, Follow my madhhab" }));

    const sheet = within(screen.getByTestId("sheet"));
    expect(sheet.getByText("Travel")).toBeTruthy();
    expect(
      sheet.getByRole("radio", { name: "Follow my madhhab" }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    await fireEvent.press(sheet.getByRole("radio", { name: "Maliki" }));

    expect(setFiqhOverride).toHaveBeenCalledWith("travel", "maliki");
    expect(screen.queryByTestId("sheet")).toBeNull();
  });

  it("closes the area sheet without saving", async () => {
    await renderWithTheme(<FiqhAdvancedEditor />);
    await fireEvent.press(screen.getByRole("button", { name: "Salah, Follow my madhhab" }));
    await fireEvent.press(screen.getByTestId("sheet-close"));

    expect(screen.queryByTestId("sheet")).toBeNull();
    expect(setFiqhOverride).not.toHaveBeenCalled();
  });
});

describe("FiqhAdvancedEditor — custom values", () => {
  it("shows the school default and starts a custom value from it", async () => {
    await renderWithTheme(<FiqhAdvancedEditor />);
    const prefs = { madhhab: "hanafi" as const };
    const days = schoolDefaultFor(prefs, "residencyDays", "travel");

    const row = screen.getByRole("button", { name: `Stay that ends travel, ${days} days` });
    await fireEvent.press(row);
    expect(setFiqhCustomValue).toHaveBeenCalledWith(
      "residencyDays",
      initialCustomValue(prefs, "residencyDays", "travel"),
    );
  });

  it("shows All views when the area follows no single school", async () => {
    await seedPrefs({ madhhab: null });
    await renderWithTheme(<FiqhAdvancedEditor />);
    expect(screen.getByRole("button", { name: "Qasr distance, All views" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Maximum hayd, All views" })).toBeTruthy();
  });

  it("edits a custom value and can return to the school default", async () => {
    await seedPrefs({ madhhab: "hanafi", fiqhCustom: { qasrDistanceKm: 80 } });
    await renderWithTheme(<FiqhAdvancedEditor />);

    expect(screen.getByText("Qasr distance: 80 km")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("stepper-inc-Qasr distance"));
    expect(setFiqhCustomValue).toHaveBeenCalledWith("qasrDistanceKm", 81);

    await fireEvent.press(screen.getByRole("button", { name: "Use school default" }));
    expect(setFiqhCustomValue).toHaveBeenCalledWith("qasrDistanceKm", undefined);
  });

  it("formats day-based custom values in days", async () => {
    await seedPrefs({ madhhab: "hanafi", fiqhCustom: { haydMaxDays: 9 } });
    await renderWithTheme(<FiqhAdvancedEditor />);
    expect(screen.getByText("Maximum hayd: 9 days")).toBeTruthy();
  });

  it("picks a nisab basis or goes back to the school default", async () => {
    await renderWithTheme(<FiqhAdvancedEditor />);
    expect(
      screen.getByRole("radio", { name: "School default" }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByRole("radio", { name: "Gold" }));
    expect(setFiqhCustomValue).toHaveBeenCalledWith("nisabBasis", "gold");
  });

  it("marks a chosen nisab basis and clears it with School default", async () => {
    await seedPrefs({ madhhab: "hanafi", fiqhCustom: { nisabBasis: "silver" } });
    await renderWithTheme(<FiqhAdvancedEditor />);

    expect(screen.getByRole("radio", { name: "Silver" }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    await fireEvent.press(screen.getByRole("radio", { name: "School default" }));
    expect(setFiqhCustomValue).toHaveBeenCalledWith("nisabBasis", undefined);
  });
});

describe("FiqhWhereAppliesEditor", () => {
  it("lists every area with differences and deep-links to each place", async () => {
    const groups = whereThisApplies();
    const first = groups[0]?.items[0];
    expect(first).toBeDefined();
    await renderWithTheme(<FiqhWhereAppliesEditor />);

    expect(screen.getByText(/^Every place in the app where the schools differ/)).toBeTruthy();
    const rows = screen.getAllByRole("button");
    expect(rows).toHaveLength(groups.reduce((sum, group) => sum + group.items.length, 0));

    await fireEvent.press(rows[0] as (typeof rows)[number]);
    expect(mockRouter.push).toHaveBeenCalledWith(first?.route);
  });
});
