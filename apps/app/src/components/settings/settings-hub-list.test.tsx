import { APP_NAME } from "@munib-tracker/shared/constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";

import i18n from "@/i18n";
import en from "@/i18n/en.json";
import * as hijriAdjustment from "@/lib/hijri-adjustment";
import * as groups from "@/lib/settings/groups";
import { getSetting } from "@/lib/settings/registry";
import type { SettingSearchEntry } from "@/lib/settings/search";
import { LAYOUT_TIP_ID, setupDismissStore } from "@/lib/settings/setup-checklist";
import type { AnySettingDef } from "@/lib/settings/types";
import { defined } from "@/test-support/assert";
import { mockAppVersion, resetAppVersionMock } from "@/test-support/mocks/app-version-provider";
import { resetAuthMock, setMockAuth } from "@/test-support/mocks/auth-provider";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { resetToastMock } from "@/test-support/mocks/toast-provider";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";

import { SettingsHubList } from "./settings-hub-list";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock(
  "@/providers/auth-provider",
  () => require("@/test-support/mocks/auth-provider").authProviderMock,
);
jest.mock(
  "@/providers/toast-provider",
  () => require("@/test-support/mocks/toast-provider").toastProviderMock,
);
jest.mock(
  "@/providers/app-version-provider",
  () => require("@/test-support/mocks/app-version-provider").appVersionProviderMock,
);
jest.mock("@/sync/sync-engine", () => ({
  ...jest.requireActual("@/sync/sync-engine"),
  readSyncMetadata: jest.fn(async () => ({})),
}));

// The notices are covered by their own suites — stub them to a marker.
jest.mock("@/components/app-update/app-update-section", () => {
  const { Text } = require("react-native");
  return { AppUpdateSection: () => <Text>notice:update</Text> };
});
jest.mock("@/components/hijri/hijri-basis-moved-card", () => {
  const { Text } = require("react-native");
  return { HijriBasisMovedCard: () => <Text>notice:hijri</Text> };
});
jest.mock("./setup-checklist-card", () => {
  const { Pressable, Text } = require("react-native");
  return {
    SetupChecklistCard: ({ onOpen }: { onOpen: (item: unknown) => void }) => (
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          onOpen({ id: "notifications", settingId: "notifications.master", titleKey: "x" })
        }
      >
        <Text>notice:setup</Text>
      </Pressable>
    ),
  };
});

const mockResults: SettingSearchEntry[] = [];
jest.mock("./settings-search-results", () => {
  const { Pressable, Text, View } = require("react-native");
  return {
    useSettingsSearch: () => mockResults,
    SettingsSearchResults: ({
      results,
      onOpen,
    }: {
      results: SettingSearchEntry[];
      onOpen: (entry: SettingSearchEntry) => void;
    }) => (
      <View>
        {results.map((entry) => (
          <Pressable key={entry.def.id} accessibilityRole="button" onPress={() => onOpen(entry)}>
            <Text>{`result:${entry.def.id}`}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

const ALL_SETUP_IDS = ["location", "notifications", "madhhab", "language", "method"];

function entry(def: AnySettingDef): SettingSearchEntry {
  return {
    def,
    title: def.id,
    subtitle: "",
    path: "",
    groupTitle: "",
    sectionTitle: "",
    keywords: "",
  } as SettingSearchEntry;
}

/** Mark the dismissals as loaded (so the hub doesn't read storage) with `dismissed`. */
function dismissed(ids: string[]) {
  setupDismissStore.setState({ dismissed: ids, isReady: true });
}

async function renderHub(selected: Parameters<typeof SettingsHubList>[0]["selected"] = null) {
  const onOpenGroup = jest.fn();
  await renderWithTheme(<SettingsHubList selected={selected} onOpenGroup={onOpenGroup} />);
  return onOpenGroup;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  mockResults.length = 0;
  resetAuthMock();
  resetToastMock();
  resetExpoRouterMock();
  resetAppVersionMock();
  setupDismissStore.setState({ dismissed: [], isReady: false });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await resetPreferences();
});

describe("SettingsHubList — clusters", () => {
  it("lists every cluster with its groups and the footer, and opens a group", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    const onOpenGroup = await renderHub();

    for (const title of Object.values(en.settingsPanel.cluster)) {
      expect(screen.getByRole("header", { name: title })).toBeTruthy();
    }
    expect(screen.getByText(i18n.t("settings.footer", { app: APP_NAME }))).toBeTruthy();

    const row = screen.getByText(en.settingsPanel.group.about);
    await fireEvent.press(row);
    expect(onOpenGroup).toHaveBeenCalledWith("about");
  });

  it("marks the group the detail pane shows as selected", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    await renderHub("about");

    const rows = screen.getAllByRole("button", { selected: true });
    expect(rows).toHaveLength(1);
    expect(rows[0].props.accessibilityLabel).toBe(en.settingsPanel.group.about);
  });

  it("skips a cluster whose groups are all unavailable", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    const real = groups.availableGroups;
    jest
      .spyOn(groups, "availableGroups")
      .mockImplementation((ctx) => real(ctx).filter((g) => g.cluster !== "help"));
    await renderHub();

    expect(screen.queryByRole("header", { name: en.settingsPanel.cluster.help })).toBeNull();
    expect(screen.queryByText(en.settingsPanel.group.about)).toBeNull();
    expect(screen.getByRole("header", { name: en.settingsPanel.cluster.worship })).toBeTruthy();
  });

  it("loads the stored dismissals on mount", async () => {
    await renderHub();

    await waitFor(() => expect(setupDismissStore.getState().isReady).toBe(true));
    expect(setupDismissStore.getState().dismissed).toEqual([]);
  });
});

describe("SettingsHubList — account card", () => {
  it("shows a guest the default title, its initial and the sign-in hint", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    await renderHub();

    const account = screen.getByRole("button", { name: en.settings.account });
    expect(screen.getByText(en.settings.accountGuest)).toBeTruthy();
    expect(
      screen.getByText(en.settings.account.slice(0, 1).toUpperCase(), {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: en.sync.now })).toBeNull();

    await fireEvent.press(account);
    expect(mockRouter.push).toHaveBeenCalledWith("/profile");
  });

  it("prefers the profile display name and shows the account photo", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    setMockAuth({ user: { displayName: "Server Name", email: "a@b.c" } });
    await renderHub();
    await setPreferences({ displayName: "Aisha", avatarUri: "file:///avatar.png" });

    expect(screen.getByRole("button", { name: "Aisha" })).toBeTruthy();
    expect(screen.queryByText("A", { includeHiddenElements: true })).toBeNull();
  });

  it.each([
    ["the account display name", { displayName: "zaid", email: "z@x.io" }, "zaid", "Z"],
    ["the email when there is no name", { email: "omar@x.io" }, "omar@x.io", "O"],
    ["the default title when the user has neither", {}, en.settings.account, "A"],
  ])("falls back to %s", async (_label, user, title, initial) => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    setMockAuth({ user });
    await renderHub();

    expect(screen.getByRole("button", { name: title })).toBeTruthy();
    expect(screen.getByText(initial, { includeHiddenElements: true })).toBeTruthy();
  });

  it("shows the last sync and a compact Sync now button when signed in", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    setMockAuth({ session: { accessToken: "tok" }, isAuthenticated: true, isGuest: false });
    await renderHub();

    expect(
      await screen.findByText(i18n.t("settingsGaps.account.lastSynced", { when: en.sync.never })),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: en.sync.now })).toBeTruthy();
    expect(screen.queryByText(en.settings.accountGuest)).toBeNull();
  });
});

describe("SettingsHubList — the single notice", () => {
  it("shows the setup checklist first when items are pending, and opens the item's group", async () => {
    dismissed(["location"]);
    const onOpenGroup = await renderHub();

    expect(screen.queryByText(en.settingsStep4.layoutTip.title)).toBeNull();
    await fireEvent.press(screen.getByText("notice:setup"));
    expect(onOpenGroup).toHaveBeenCalledWith("notifications", "notifications.master");
  });

  it("shows the layout tip once setup is done, and hides it when dismissed", async () => {
    dismissed(ALL_SETUP_IDS);
    await renderHub();

    expect(screen.queryByText("notice:setup")).toBeNull();
    expect(screen.getByText(en.settingsStep4.layoutTip.body)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: en.settingsStep4.layoutTip.dismiss }));

    await waitFor(() => expect(screen.queryByText(en.settingsStep4.layoutTip.title)).toBeNull());
    expect(setupDismissStore.getState().dismissed).toContain(LAYOUT_TIP_ID);
  });

  it("shows nothing once every item and the tip are dismissed", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    await renderHub();

    for (const marker of ["notice:update", "notice:hijri", "notice:setup"]) {
      expect(screen.queryByText(marker)).toBeNull();
    }
    expect(screen.queryByText(en.settingsStep4.layoutTip.title)).toBeNull();
  });

  it("puts a moved Hijri basis above the setup checklist", async () => {
    dismissed([]);
    jest.spyOn(hijriAdjustment, "hijriBasisMismatch").mockReturnValue(true);
    await renderHub();

    expect(screen.getByText("notice:hijri")).toBeTruthy();
    expect(screen.queryByText("notice:setup")).toBeNull();
  });

  it.each([
    ["a required update", { updateRequired: "hard" }, false],
    ["a soft update the user already dismissed", { updateRequired: "soft" }, true],
  ] as const)("puts %s above everything else", async (_label, meta, promptDismissed) => {
    dismissed([]);
    jest.spyOn(hijriAdjustment, "hijriBasisMismatch").mockReturnValue(true);
    Object.assign(mockAppVersion, {
      hasPendingUpdate: true,
      versionMeta: { ...meta },
      updatePromptDismissed: promptDismissed,
    });
    await renderHub();

    expect(screen.getByText("notice:update")).toBeTruthy();
    expect(screen.queryByText("notice:hijri")).toBeNull();
  });

  it.each([
    ["a soft update whose prompt is still showing", true, { updateRequired: "soft" }],
    ["a pending update without version info", true, null],
    ["version info without a pending update", false, { updateRequired: "hard" }],
  ] as const)("leaves the update notice to %s", async (_label, pending, meta) => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    Object.assign(mockAppVersion, {
      hasPendingUpdate: pending,
      versionMeta: meta,
      updatePromptDismissed: false,
    });
    await renderHub();

    expect(screen.queryByText("notice:update")).toBeNull();
  });

  describe("on TV", () => {
    usePlatform({ isTV: true });

    it("never shows the Hijri notice and only lists TV groups", async () => {
      dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
      const mismatch = jest.spyOn(hijriAdjustment, "hijriBasisMismatch").mockReturnValue(true);
      await renderHub();

      expect(screen.queryByText("notice:hijri")).toBeNull();
      expect(mismatch).not.toHaveBeenCalled();
      expect(screen.queryByText(en.settingsPanel.group.fiqh)).toBeNull();
      expect(screen.getByText(en.settingsPanel.group.about)).toBeTruthy();
    });
  });
});

describe("SettingsHubList — search", () => {
  async function search(text: string) {
    await fireEvent.changeText(
      screen.getByPlaceholderText(en.settingsPanel.searchPlaceholder),
      text,
    );
  }

  it("keeps the hub while the query is shorter than two characters", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    mockResults.push(entry(defined(getSetting("fiqh.madhhab"), "fiqh.madhhab")));
    await renderHub();

    await search(" a ");
    expect(screen.queryByText("result:fiqh.madhhab")).toBeNull();
    expect(screen.getByRole("header", { name: en.settingsPanel.cluster.worship })).toBeTruthy();
  });

  it("swaps the hub for results and opens a result in its group", async () => {
    dismissed([...ALL_SETUP_IDS, LAYOUT_TIP_ID]);
    mockResults.push(entry(defined(getSetting("fiqh.madhhab"), "fiqh.madhhab")));
    const onOpenGroup = await renderHub();

    await search("madhhab");
    expect(screen.queryByRole("header", { name: en.settingsPanel.cluster.worship })).toBeNull();
    await fireEvent.press(screen.getByText("result:fiqh.madhhab"));

    expect(onOpenGroup).toHaveBeenCalledWith("fiqh", "fiqh.madhhab");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("opens an unlisted link option on its own screen", async () => {
    const base = defined(getSetting("fiqh.madhhab"), "fiqh.madhhab");
    mockResults.push(
      entry({
        ...base,
        id: "x.rich",
        listed: false,
        control: { kind: "link", href: "/qibla" },
      } as AnySettingDef),
    );
    const onOpenGroup = await renderHub();

    await search("qibla");
    await fireEvent.press(screen.getByText("result:x.rich"));

    expect(mockRouter.push).toHaveBeenCalledWith("/qibla");
    expect(onOpenGroup).not.toHaveBeenCalled();
  });

  it("opens a listed link option inside its group", async () => {
    const base = defined(getSetting("fiqh.madhhab"), "fiqh.madhhab");
    mockResults.push(
      entry({
        ...base,
        id: "x.listed",
        control: { kind: "link", href: "/qibla" },
      } as AnySettingDef),
    );
    const onOpenGroup = await renderHub();

    await search("qibla");
    await act(async () => fireEvent.press(screen.getByText("result:x.listed")));

    expect(onOpenGroup).toHaveBeenCalledWith("fiqh", "x.listed");
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});
