import { act, fireEvent, renderHook, screen } from "@testing-library/react-native";

import {
  FAMILY_TIES_HOME_MODULE,
  FamilyTiesHomeCard,
  isMuhasabahTime,
  MUHASABAH_HOME_MODULE,
  MuhasabahHomeCard,
  useFamilyTiesDueCount,
  useMuhasabahHomeCard,
} from "@/components/self-review/home-cards";
import { computeLocationPrayerTimes, DEFAULT_LOCATION } from "@/lib/location";
import { buildStoredLocation } from "@/test-support/fixtures/location";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

type Item = { kind: string; date?: string; intention?: string };

const mockVaults = {
  muhasabah: { status: "ready", items: [] as Item[] },
  relatives: { status: "ready", items: [] as Item[] },
  lockJournals: false,
  dueCount: 0,
};
const mockMuhasabahLoad = jest.fn(async () => undefined);
const mockRelativesLoad = jest.fn(async () => undefined);
const mockRunRetention = jest.fn(async () => undefined);

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/muhasabah/muhasabah-store", () => ({
  muhasabahVault: {
    useStatus: () => ({ status: mockVaults.muhasabah.status }),
    useItems: () => mockVaults.muhasabah.items,
    actions: { load: () => mockMuhasabahLoad() },
  },
  muhasabahActions: { runRetention: () => mockRunRetention() },
  entriesOf: (items: Item[]) => items.filter((item) => item.kind === "entry"),
}));
jest.mock("@/lib/family-ties/family-ties-store", () => ({
  relativesVault: {
    useStatus: () => ({ status: mockVaults.relatives.status }),
    useItems: () => mockVaults.relatives.items,
    actions: { load: () => mockRelativesLoad() },
  },
  relativesOf: (items: Item[]) => items.filter((item) => item.kind === "relative"),
}));
jest.mock("@/lib/family-ties/model", () => ({
  buildDueList: (relatives: unknown[]) => relatives.slice(0, mockVaults.dueCount),
}));
jest.mock("@/lib/vault", () => ({
  ...jest.requireActual("@/lib/vault"),
  useVaultLockJournals: () => mockVaults.lockJournals,
}));

/** 2026-03-10 at a local hour (the default location falls back to 20:00 for the evening). */
const localAt = (hour: number, day = 10) => new Date(2026, 2, day, hour, 30);

beforeEach(() => {
  resetExpoRouterMock();
  mockVaults.muhasabah = { status: "ready", items: [] };
  mockVaults.relatives = { status: "ready", items: [] };
  mockVaults.lockJournals = false;
  mockVaults.dueCount = 0;
  mockMuhasabahLoad.mockClear();
  mockRelativesLoad.mockClear();
  mockRunRetention.mockReset().mockResolvedValue(undefined);
  jest.useFakeTimers({ now: localAt(21) });
});

afterEach(() => jest.useRealTimers());

describe("home module ids", () => {
  it("exposes stable ids for hiddenHomeModules", () => {
    expect(MUHASABAH_HOME_MODULE).toBe("muhasabah");
    expect(FAMILY_TIES_HOME_MODULE).toBe("family-ties-due");
  });
});

describe("isMuhasabahTime", () => {
  it("counts the small hours before the 04:00 rollover as the evening", () => {
    expect(isMuhasabahTime(localAt(2), buildStoredLocation())).toBe(true);
  });

  it("uses the 20:00 fallback without a real location", () => {
    expect(isMuhasabahTime(localAt(19), DEFAULT_LOCATION)).toBe(false);
    expect(isMuhasabahTime(localAt(20), DEFAULT_LOCATION)).toBe(true);
  });

  it("starts at Isha for a real location", () => {
    // A location on the machine's own meridian keeps Isha in the local evening in any TZ.
    const offsetMinutes = localAt(12).getTimezoneOffset();
    const longitude = Math.max(-180, Math.min(180, -offsetMinutes / 4));
    const location = buildStoredLocation({ latitude: 30, longitude });
    const isha = computeLocationPrayerTimes(location, localAt(12)).isha;
    expect(isMuhasabahTime(new Date(isha.getTime() - 60_000), location)).toBe(false);
    expect(isMuhasabahTime(new Date(isha.getTime() + 60_000), location)).toBe(true);
  });
});

describe("useMuhasabahHomeCard", () => {
  const onPlatform = usePlatformSwitch();

  it("loads the vault once and runs retention once it is ready", async () => {
    mockVaults.muhasabah.items = [{ kind: "config" }];
    const { result, rerender } = await renderHook(() => useMuhasabahHomeCard(true));

    expect(mockMuhasabahLoad).toHaveBeenCalledTimes(1);
    expect(mockRunRetention).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ kind: "reflect" });

    await rerender({});
    expect(mockRunRetention).toHaveBeenCalledTimes(1);
  });

  it("swallows a failed retention purge", async () => {
    mockVaults.muhasabah.items = [{ kind: "config" }];
    mockRunRetention.mockRejectedValue(new Error("purge failed"));
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    // Only the pending timers: the card's live clock re-arms an interval forever.
    // Inside act: the clock's tick is a state update.
    await act(async () => {
      await jest.runOnlyPendingTimersAsync();
    });
    expect(result.current).toEqual({ kind: "reflect" });
  });

  it("stays hidden and idle when disabled", async () => {
    mockVaults.muhasabah.items = [{ kind: "config" }];
    const { result } = await renderHook(() => useMuhasabahHomeCard(false));
    expect(result.current).toBeNull();
    expect(mockMuhasabahLoad).not.toHaveBeenCalled();
    expect(mockRunRetention).not.toHaveBeenCalled();
  });

  it("stays hidden on TV", async () => {
    onPlatform({ isTV: true });
    mockVaults.muhasabah.items = [{ kind: "config" }];
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    expect(result.current).toBeNull();
    expect(mockMuhasabahLoad).not.toHaveBeenCalled();
  });

  it("stays hidden while the vault is locked", async () => {
    mockVaults.muhasabah = { status: "locked", items: [{ kind: "config" }] };
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    expect(result.current).toBeNull();
    expect(mockMuhasabahLoad).toHaveBeenCalled();
    expect(mockRunRetention).not.toHaveBeenCalled();
  });

  it("stays hidden for someone who never used muhasabah", async () => {
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    expect(result.current).toBeNull();
  });

  it("shows tonight's review as done once it is saved", async () => {
    mockVaults.muhasabah.items = [{ kind: "entry", date: "2026-03-10" }];
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    expect(result.current).toEqual({ kind: "done" });
  });

  it("shows yesterday's intention during the day", async () => {
    jest.setSystemTime(localAt(10));
    mockVaults.muhasabah.items = [
      { kind: "entry", date: "2026-03-09", intention: "  Call my mother  " },
    ];
    const { result } = await renderHook(() => useMuhasabahHomeCard(true));
    expect(result.current).toEqual({ kind: "intention", intention: "Call my mother" });
  });
});

describe("useFamilyTiesDueCount", () => {
  const onPlatform = usePlatformSwitch();

  it("counts the relatives due today", async () => {
    mockVaults.relatives.items = [{ kind: "relative" }, { kind: "relative" }];
    mockVaults.dueCount = 2;
    const { result } = await renderHook(() => useFamilyTiesDueCount(true));
    expect(mockRelativesLoad).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(2);
  });

  it("returns null when nobody is due", async () => {
    mockVaults.relatives.items = [{ kind: "relative" }];
    const { result } = await renderHook(() => useFamilyTiesDueCount(true));
    expect(result.current).toBeNull();
  });

  it("returns null while locked, disabled or on TV", async () => {
    mockVaults.relatives = { status: "locked", items: [{ kind: "relative" }] };
    mockVaults.dueCount = 1;
    expect((await renderHook(() => useFamilyTiesDueCount(true))).result.current).toBeNull();

    mockVaults.relatives.status = "ready";
    mockRelativesLoad.mockClear();
    expect((await renderHook(() => useFamilyTiesDueCount(false))).result.current).toBeNull();
    expect(mockRelativesLoad).not.toHaveBeenCalled();

    onPlatform({ isTV: true });
    expect((await renderHook(() => useFamilyTiesDueCount(true))).result.current).toBeNull();
    expect(mockRelativesLoad).not.toHaveBeenCalled();
  });
});

describe("MuhasabahHomeCard", () => {
  it("invites tonight's review and opens muhasabah", async () => {
    await renderWithTheme(<MuhasabahHomeCard state={{ kind: "reflect" }} />);
    const card = screen.getByLabelText("Tonight's muhasabah. A minute with yourself before sleep");
    await fireEvent.press(card);
    expect(mockRouter.push).toHaveBeenCalledWith("/muhasabah");
  });

  it("confirms a finished review", async () => {
    await renderWithTheme(<MuhasabahHomeCard state={{ kind: "done" }} />);
    expect(
      screen.getByLabelText("Tonight's muhasabah. Done for tonight. Alhamdulillah."),
    ).toBeTruthy();
  });

  it("shows yesterday's intention text", async () => {
    await renderWithTheme(
      <MuhasabahHomeCard state={{ kind: "intention", intention: "Call my mother" }} />,
    );
    expect(screen.getByLabelText("Today's intention. Call my mother")).toBeTruthy();
  });

  it("keeps the intention text off Home while journals are locked", async () => {
    mockVaults.lockJournals = true;
    await renderWithTheme(
      <MuhasabahHomeCard state={{ kind: "intention", intention: "Call my mother" }} />,
    );
    expect(
      screen.getByLabelText("Today's intention. Your intention from last night is waiting"),
    ).toBeTruthy();
    expect(screen.queryByText("Call my mother")).toBeNull();
  });
});

describe("FamilyTiesHomeCard", () => {
  it("shows the count only and opens family ties", async () => {
    await renderWithTheme(<FamilyTiesHomeCard count={1} />);
    const card = screen.getByLabelText("Family ties. 1 relative would love to hear from you");
    await fireEvent.press(card);
    expect(mockRouter.push).toHaveBeenCalledWith("/family-ties");
  });
});
