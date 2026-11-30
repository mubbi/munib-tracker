import { DEFAULT_USER_PREFERENCES } from "@munib-tracker/shared/constants";
import { act, fireEvent, screen } from "@testing-library/react-native";

import * as notificationPlatform from "@/lib/notifications/platform";
import * as registry from "@/lib/settings/registry";
import { preferencesStore } from "@/stores/preferences-store";
import { deferred } from "@/test-support/async";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { usePlatformSwitch } from "@/test-support/platform";
import { resetPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import {
  DoneStep,
  LanguageStep,
  LocationStep,
  MadhhabStep,
  PersonaliseStep,
  RemindersStep,
} from "./setup-steps";

type Action = { label: string; onPress: () => void; disabled?: boolean };

// The shell's chrome is covered by its own suite: render the step's title and actions only.
// Actions stay pressable while reported disabled, so a press that lands before the
// disabled state reaches the screen (fast double tap, key repeat) can be simulated.
jest.mock("./setup-shell", () => {
  const { Pressable, Text, View } = require("react-native");
  const ActionButton = ({ action }: { action: Action }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!action.disabled }}
      onPress={action.onPress}
    >
      <Text>{action.label}</Text>
    </Pressable>
  );
  return {
    SetupShell: ({
      title,
      primary,
      secondary,
      children,
    }: {
      title: string;
      primary: Action;
      secondary?: Action;
      children?: unknown;
    }) => (
      <View>
        <Text>{title}</Text>
        {children}
        <ActionButton action={primary} />
        {secondary ? <ActionButton action={secondary} /> : null}
      </View>
    ),
  };
});

jest.mock("@/components/settings/setting-row", () => ({
  SettingRow: ({ def }: { def: { id: string } }) => {
    const { Text } = require("react-native");
    return <Text>{`setting ${def.id}`}</Text>;
  },
}));
jest.mock("@/components/settings/settings-rows", () => ({
  SettingsRow: ({
    title,
    value,
    onPress,
  }: {
    title: string;
    value: string;
    onPress: () => void;
  }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}>
        <Text>{`${title}: ${value}`}</Text>
      </Pressable>
    );
  },
}));
jest.mock("@/components/settings/setup-checklist-card", () => ({
  SetupChecklistCard: ({ onOpen }: { onOpen: (item: { id: string }) => void }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable onPress={() => onOpen({ id: "madhhab" })}>
        <Text>checklist</Text>
      </Pressable>
    );
  },
}));
jest.mock("@/components/language-picker-sheet", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    LanguageSelectRow: ({ locale, onPress }: { locale: string; onPress: () => void }) => (
      <Pressable onPress={onPress}>
        <Text>{`language row ${locale}`}</Text>
      </Pressable>
    ),
    LanguagePickerSheet: ({
      visible,
      onSelect,
      onClose,
    }: {
      visible: boolean;
      onSelect: (locale: string) => void;
      onClose: () => void;
    }) =>
      visible ? (
        <View>
          <Pressable onPress={() => onSelect("ur")}>
            <Text>pick Urdu</Text>
          </Pressable>
          <Pressable onPress={onClose}>
            <Text>close languages</Text>
          </Pressable>
        </View>
      ) : null,
  };
});
jest.mock("@/components/fiqh/madhhab-picker", () => ({
  MadhhabPicker: ({ onChange }: { onChange: (choice: string) => void }) => {
    const { Pressable, Text } = require("react-native");
    return (
      <Pressable onPress={() => onChange("hanafi")}>
        <Text>pick Hanafi</Text>
      </Pressable>
    );
  },
}));

const mockChooser = {
  choose: jest.fn(async () => undefined),
  offer: null as null | { school: string; asr: string },
  acceptOffer: jest.fn(async () => undefined),
  declineOffer: jest.fn(),
};
jest.mock("@/components/fiqh/madhhab-chooser", () => ({
  useMadhhabChooser: () => mockChooser,
  AsrOfferCard: ({ onAccept, onDecline }: { onAccept: () => void; onDecline: () => void }) => {
    const { Pressable, Text, View } = require("react-native");
    return (
      <View>
        <Pressable onPress={onAccept}>
          <Text>accept Asr</Text>
        </Pressable>
        <Pressable onPress={onDecline}>
          <Text>decline Asr</Text>
        </Pressable>
      </View>
    );
  },
}));

const mockChooseLanguage = jest.fn(async (_locale: string) => undefined);
jest.mock("@/lib/onboarding/setup-flow", () => ({
  ...jest.requireActual("@/lib/onboarding/setup-flow"),
  chooseSetupLanguage: (locale: string) => mockChooseLanguage(locale),
}));

const mockLocation = {
  value: { source: "default", madhab: "shafi" } as { source: string; madhab: string },
  status: "idle",
  request: jest.fn(async () => undefined),
};
jest.mock("@/stores/location-store", () => ({
  ...jest.requireActual("@/stores/location-store"),
  useLocation: () => mockLocation.value,
  useLocationStatus: () => mockLocation.status,
  useLocationActions: () => ({ requestDeviceLocation: mockLocation.request }),
}));

const mockSideEffects = jest.fn(async (_effects: string[]) => undefined);
jest.mock("@/lib/settings/side-effects", () => ({
  runSideEffects: (effects: string[]) => mockSideEffects(effects),
}));

const mockNotifications = {
  canEnable: true,
  enable: jest.fn(async (_options: unknown) => undefined),
  webRequest: { kind: "web-request" },
};
jest.mock("@/lib/notifications/permissions", () => ({
  canEnableLocalReminders: () => mockNotifications.canEnable,
}));
jest.mock("@/lib/notifications/web-environment", () => ({
  beginWebNotificationPermissionRequest: () => mockNotifications.webRequest,
}));
jest.mock("@/lib/settings/actions", () => ({
  enableNotifications: (options: unknown) => mockNotifications.enable(options),
}));
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);

/** Setting ids the registry should report as missing in a test (spied per test). */
const missingSettings = new Set<string>();
const realGetSetting = registry.getSetting;

/** `isWeb` is fixed when the module loads (preloaded by jest.setup): override the export. */
const realIsWeb = notificationPlatform.isWeb;
function setIsWeb(value: boolean) {
  Object.defineProperty(notificationPlatform, "isWeb", {
    value,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  setIsWeb(realIsWeb);
  jest.restoreAllMocks();
});

const CHROME = { position: 1, total: 5, done: false, onBack: jest.fn() };
const press = (label: string) => fireEvent.press(screen.getByText(label));
const isDisabled = (label: string) =>
  screen.getByRole("button", { name: label }).props.accessibilityState?.disabled;

/**
 * Seeds preferences through the store's own write path (state + storage): the theme
 * provider's start-up migration re-reads stored preferences, which would drop
 * values seeded into the state alone.
 */
const seedPreferences = (
  patch: Parameters<ReturnType<typeof preferencesStore.getState>["update"]>[0],
) => act(() => preferencesStore.getState().update(patch));

beforeAll(() => preferencesStore.getState().load());

beforeEach(async () => {
  await resetPreferences();
  await seedPreferences({
    madhhab: undefined,
    notificationPrefs: DEFAULT_USER_PREFERENCES.notificationPrefs,
  });
  resetAuthMock();
  missingSettings.clear();
  jest
    .spyOn(registry, "getSetting")
    .mockImplementation((id) => (missingSettings.has(id) ? undefined : realGetSetting(id)));
  mockChooser.offer = null;
  mockChooser.choose.mockClear();
  mockChooser.acceptOffer.mockClear();
  mockChooser.declineOffer.mockClear();
  mockChooseLanguage.mockClear();
  mockLocation.value = { source: "default", madhab: "shafi" };
  mockLocation.status = "idle";
  mockLocation.request.mockReset().mockResolvedValue(undefined);
  mockSideEffects.mockClear();
  mockNotifications.canEnable = true;
  mockNotifications.enable.mockReset().mockResolvedValue(undefined);
});

describe("LanguageStep", () => {
  it("opens the language picker, applies a choice and closes", async () => {
    const onNext = jest.fn();
    await renderWithTheme(<LanguageStep chrome={CHROME} onNext={onNext} />);
    expect(screen.getByText("setting language.translation")).toBeTruthy();
    await press("language row en");
    await press("pick Urdu");
    expect(mockChooseLanguage).toHaveBeenCalledWith("ur");
    await press("close languages");
    expect(screen.queryByText("pick Urdu")).toBeNull();
    await press("Next");
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("leaves out a setting the registry doesn't know", async () => {
    missingSettings.add("language.translation");
    await renderWithTheme(<LanguageStep chrome={CHROME} onNext={jest.fn()} />);
    expect(screen.queryByText("setting language.translation")).toBeNull();
  });
});

describe("LocationStep", () => {
  const onPlatform = usePlatformSwitch();

  it("asks for the device location first (no skip on iPhone)", async () => {
    await renderWithTheme(<LocationStep chrome={CHROME} onNext={jest.fn()} />);
    expect(screen.getByText("Where do you pray?")).toBeTruthy();
    expect(screen.queryByText("Search for my city instead")).toBeNull();
    await press("Continue");
    expect(mockLocation.request).toHaveBeenCalledTimes(1);
    expect(mockSideEffects).toHaveBeenCalledWith(["refresh-prayer-times"]);
    expect(screen.getByText("Salah times & location")).toBeTruthy();
    expect(screen.getByText("Salah times use Makkah until you choose your place.")).toBeTruthy();
  });

  it("ignores a second tap while locating", async () => {
    const pending = deferred<undefined>();
    mockLocation.request.mockReturnValue(pending.promise);
    await renderWithTheme(<LocationStep chrome={CHROME} onNext={jest.fn()} />);
    await press("Continue");
    expect(isDisabled("Getting your location…")).toBe(true);
    await press("Getting your location…");
    await act(async () => pending.resolve(undefined));
    expect(mockLocation.request).toHaveBeenCalledTimes(1);
  });

  it("offers choosing a city instead on Android", async () => {
    onPlatform({ OS: "android" });
    await renderWithTheme(<LocationStep chrome={CHROME} onNext={jest.fn()} />);
    await press("Search for my city instead");
    expect(mockLocation.request).not.toHaveBeenCalled();
    expect(screen.getByText("Salah times & location")).toBeTruthy();
  });

  it("confirms a saved place straight away and says when access is off", async () => {
    mockLocation.value = { source: "device", madhab: "shafi" };
    mockLocation.status = "denied";
    const onNext = jest.fn();
    await renderWithTheme(<LocationStep chrome={CHROME} onNext={onNext} />);
    expect(screen.getByText(/Location access is off/)).toBeTruthy();
    expect(screen.queryByText(/use Makkah until you choose/)).toBeNull();
    expect(screen.getByText("setting prayer-times.method")).toBeTruthy();
    await press("Next");
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});

describe("MadhhabStep", () => {
  it("lets an unset madhhab be decided later", async () => {
    await seedPreferences({ madhhab: undefined });
    const onNext = jest.fn();
    await renderWithTheme(<MadhhabStep chrome={CHROME} onNext={onNext} quiet />);
    expect(isDisabled("Next")).toBe(true);
    await press("pick Hanafi");
    expect(mockChooser.choose).toHaveBeenCalledWith("hanafi");
    await press("Decide later");
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("offers the matching Asr calculation once a school is set", async () => {
    await seedPreferences({ madhhab: "hanafi" });
    mockChooser.offer = { school: "hanafi", asr: "hanafi" };
    await renderWithTheme(<MadhhabStep chrome={CHROME} onNext={jest.fn()} quiet={false} />);
    expect(screen.queryByText("Decide later")).toBeNull();
    expect(isDisabled("Next")).toBe(false);
    await press("accept Asr");
    expect(mockChooser.acceptOffer).toHaveBeenCalledTimes(1);
    await press("decline Asr");
    expect(mockChooser.declineOffer).toHaveBeenCalledTimes(1);
  });
});

describe("RemindersStep", () => {
  const onPlatform = usePlatformSwitch();

  it("turns reminders on with the signed-in token", async () => {
    setMockAuth({ session: { accessToken: "tok" } });
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={jest.fn()} />);
    expect(screen.getByText("Never miss a Salah")).toBeTruthy();
    expect(screen.queryByText("Set up later")).toBeNull();
    await press("Continue");
    expect(mockNotifications.enable).toHaveBeenCalledWith({
      webPermissionRequest: null,
      accessToken: "tok",
    });
    expect(screen.getByText("Reminders are off")).toBeTruthy();
  });

  it("starts the browser permission request inside the tap on web", async () => {
    setIsWeb(true);
    mockNotifications.canEnable = false;
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={jest.fn()} />);
    await press("Continue");
    expect(mockNotifications.enable).toHaveBeenCalledWith({
      webPermissionRequest: mockNotifications.webRequest,
      accessToken: undefined,
    });
  });

  it("skips enabling where local reminders aren't supported", async () => {
    mockNotifications.canEnable = false;
    const onNext = jest.fn();
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={onNext} />);
    await press("Continue");
    expect(mockNotifications.enable).not.toHaveBeenCalled();
    expect(screen.getByText("Reminders are off")).toBeTruthy();
    await press("Next");
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("ignores a second tap while setting up and offers Set up later off iPhone", async () => {
    onPlatform({ OS: "android" });
    const pending = deferred<undefined>();
    mockNotifications.enable.mockReturnValue(pending.promise);
    const onNext = jest.fn();
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={onNext} />);
    await press("Continue");
    expect(isDisabled("Setting up…")).toBe(true);
    expect(isDisabled("Set up later")).toBe(true);
    await press("Setting up…");
    await act(async () => pending.resolve(undefined));
    expect(mockNotifications.enable).toHaveBeenCalledTimes(1);
    expect(onNext).not.toHaveBeenCalled();
  });

  it("offers Set up later as a skip on Android", async () => {
    onPlatform({ OS: "android" });
    const onNext = jest.fn();
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={onNext} />);
    await press("Set up later");
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(mockNotifications.enable).not.toHaveBeenCalled();
  });

  it("tunes the main reminders once they are on", async () => {
    await seedPreferences({
      notificationPrefs: { ...DEFAULT_USER_PREFERENCES.notificationPrefs, masterEnabled: true },
    });
    await renderWithTheme(<RemindersStep chrome={CHROME} onNext={jest.fn()} />);
    expect(screen.getByText("Reminders are on")).toBeTruthy();
  });
});

describe("PersonaliseStep", () => {
  it("offers Finish later on first run", async () => {
    const onFinishLater = jest.fn();
    await renderWithTheme(
      <PersonaliseStep chrome={CHROME} onNext={jest.fn()} onFinishLater={onFinishLater} />,
    );
    await press("Finish later");
    expect(onFinishLater).toHaveBeenCalledTimes(1);
  });

  it("has no Finish later when re-running setup", async () => {
    await renderWithTheme(<PersonaliseStep chrome={CHROME} onNext={jest.fn()} />);
    expect(screen.getByText("Make it yours")).toBeTruthy();
    expect(screen.queryByText("Finish later")).toBeNull();
  });
});

describe("DoneStep", () => {
  const onPlatform = usePlatformSwitch();

  async function renderDone(props: Partial<Parameters<typeof DoneStep>[0]> = {}) {
    const onJump = jest.fn();
    const onFinish = jest.fn();
    await renderWithTheme(
      <DoneStep
        chrome={{ ...CHROME, done: true }}
        onJump={onJump}
        onFinish={onFinish}
        rerun={false}
        destination="/"
        {...props}
      />,
    );
    return { onJump, onFinish };
  }

  it("jumps back to each recapped step", async () => {
    const { onJump } = await renderDone();
    await fireEvent.press(screen.getByLabelText("App language"));
    await fireEvent.press(screen.getByLabelText("Current location"));
    await fireEvent.press(screen.getByLabelText("Calculation method"));
    await fireEvent.press(screen.getByLabelText("My madhhab"));
    await fireEvent.press(screen.getByLabelText("Reminders & notifications"));
    await press("checklist");
    expect(onJump.mock.calls).toEqual([
      ["language"],
      ["location"],
      ["location"],
      ["madhhab"],
      ["reminders"],
      ["madhhab"],
    ]);
  });

  it("finishes with Begin on first run", async () => {
    const { onFinish } = await renderDone();
    await press("Begin");
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ rerun: true }, "Done"],
    [{ destination: "back" as const }, "Done"],
    [{ destination: "/login" as const }, "Sign in to sync"],
  ])("labels the finish action for %j as %s", async (props, label) => {
    await renderDone(props);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("shows no reminders row on TV and an empty summary for an unknown setting", async () => {
    onPlatform({ isTV: true });
    missingSettings.add("fiqh.madhhab");
    await renderDone();
    expect(screen.queryByLabelText("Reminders & notifications")).toBeNull();
    expect(screen.getByText("My madhhab: ")).toBeTruthy();
  });
});
