import type { MiqatPoint, UmrahSession } from "@munib-tracker/shared/types";
import { createUmrahSession, type MiqatProximity } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";

import { MiqatCard } from "@/components/umrah/miqat-card";
import i18n from "@/i18n";
import { triggerHaptic } from "@/lib/haptics";
import { checkMiqatProximity, type MiqatCheckResult } from "@/lib/umrah/miqat";
import { deferred } from "@/test-support/async";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderWithTheme } from "@/test-support/render";

jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/lib/umrah/miqat", () => ({ checkMiqatProximity: jest.fn() }));
// The callout tone is visual only — surface it so the countdown urgency is assertable.
jest.mock("@/components/jannah/primitives", () => {
  const { Text } = require("react-native");
  return {
    JannahCallout: ({ tone = "info", children }: { tone?: string; children: unknown }) => (
      <Text testID={`callout-${tone}`}>{children}</Text>
    ),
  };
});

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);
const NOW = new Date("2026-03-01T10:00:00.000Z");
const RECHECK_MS = 2 * 60_000;

const MIQAT: MiqatPoint = {
  id: "yalamlam",
  wikidata: "Q1",
  latitude: 20.5,
  longitude: 39.9,
};
const ok = (distanceKm: number, approaching: boolean): MiqatCheckResult => ({
  status: "ok",
  proximity: { miqat: MIQAT, distanceKm, approaching } satisfies MiqatProximity,
});

function buildSession(overrides: Partial<UmrahSession> = {}): UmrahSession {
  return { ...createUmrahSession("s1", "2026-03-01T09:00:00.000Z"), step: "miqat", ...overrides };
}

async function renderCard(overrides: Partial<UmrahSession> = {}) {
  const onSetTravel = jest.fn();
  await renderWithTheme(<MiqatCard session={buildSession(overrides)} onSetTravel={onSetTravel} />);
  return onSetTravel;
}

const checkButton = () => screen.getByRole("button", { name: t("umrahMode.miqat.check") });
const flush = () => act(async () => {});

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.mocked(checkMiqatProximity).mockReset();
  jest.mocked(triggerHaptic).mockClear();
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
});
afterEach(() => {
  announce.mockRestore();
  jest.useRealTimers();
});

describe("MiqatCard travel mode", () => {
  it("defaults to land and switches to air", async () => {
    jest.mocked(checkMiqatProximity).mockResolvedValue({ status: "denied" });
    const onSetTravel = await renderCard();

    expect(screen.getByRole("radio", { name: t("umrahMode.miqat.byLand") })).toBeChecked();
    expect(screen.getByText(t("umrahMode.miqat.landHint"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: t("umrahMode.miqat.byAir") }));
    expect(onSetTravel).toHaveBeenCalledWith({ travelMode: "air" });
  });
});

describe("MiqatCard by land", () => {
  it("quietly checks on open without prompting and stays idle when not permitted", async () => {
    jest.mocked(checkMiqatProximity).mockResolvedValue({ status: "denied" });
    await renderCard();
    await flush();

    expect(checkMiqatProximity).toHaveBeenCalledWith(false);
    expect(screen.queryByText(t("umrahMode.miqat.denied"))).toBeNull();
  });

  it("alerts once when approaching, and not again on the quiet re-check", async () => {
    jest.mocked(checkMiqatProximity).mockResolvedValue(ok(12.4, true));
    await renderCard();
    await flush();

    const name = t("umrahMode.miqat.name.yalamlam");
    expect(screen.getByTestId("callout-warning")).toHaveTextContent(
      t("umrahMode.miqat.approaching", { name, distance: 12 }),
    );
    expect(triggerHaptic).toHaveBeenCalledWith("warning");
    expect(announce).toHaveBeenCalledWith(t("umrahMode.miqat.approachingTitle"));

    await act(async () => {
      jest.advanceTimersByTime(RECHECK_MS);
    });
    expect(checkMiqatProximity).toHaveBeenCalledTimes(2);
    expect(triggerHaptic).toHaveBeenCalledTimes(1);
  });

  it("shows the nearest miqat (at least 1 km) when not approaching", async () => {
    jest.mocked(checkMiqatProximity).mockResolvedValue(ok(0.2, false));
    await renderCard();
    await flush();

    expect(screen.getByTestId("umrah-miqat-distance")).toHaveTextContent(
      t("umrahMode.miqat.nearest", { name: t("umrahMode.miqat.name.yalamlam"), distance: 1 }),
    );
    expect(screen.queryByTestId("callout-warning")).toBeNull();
    expect(triggerHaptic).not.toHaveBeenCalled();
  });

  it.each([
    ["denied", "umrahMode.miqat.denied"],
    ["unavailable", "umrahMode.miqat.unavailable"],
  ] as const)("a tapped check shows progress, then the %s message", async (status, key) => {
    jest.mocked(checkMiqatProximity).mockResolvedValueOnce({ status: "unavailable" });
    await renderCard();
    await flush();
    expect(screen.queryByText(t(key))).toBeNull();

    const pending = deferred<MiqatCheckResult>();
    jest.mocked(checkMiqatProximity).mockReturnValueOnce(pending.promise);
    await fireEvent.press(checkButton());

    expect(checkMiqatProximity).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("button", { name: t("umrahMode.miqat.checking") })).toBeDisabled();
    await act(async () => pending.resolve({ status }));
    expect(screen.getByText(t(key))).toBeTruthy();
    expect(checkButton()).toBeEnabled();
  });
});

describe("MiqatCard by air", () => {
  const onPlatform = usePlatformSwitch();
  const input = () => screen.getByTestId("umrah-flight-input");
  const setButton = () => screen.getByRole("button", { name: t("umrahMode.miqat.flightSet") });

  it("asks for the crossing time with no countdown yet", async () => {
    await renderCard({ travelMode: "air" });

    expect(screen.getByRole("radio", { name: t("umrahMode.miqat.byAir") })).toBeChecked();
    expect(checkMiqatProximity).not.toHaveBeenCalled();
    expect(screen.queryByTestId("callout-info")).toBeNull();
    expect(screen.queryByTestId("callout-warning")).toBeNull();
    expect(screen.queryByRole("button", { name: t("umrahMode.miqat.flightClear") })).toBeNull();
    expect(input().props.onSubmitEditing).toBeUndefined();
  });

  it("keeps only digits and a colon, at most five characters", async () => {
    await renderCard({ travelMode: "air" });

    await fireEvent.changeText(input(), "1a4:3b05");

    expect(input().props.value).toBe("14:30");
  });

  it("rejects an impossible time", async () => {
    const onSetTravel = await renderCard({ travelMode: "air" });

    await fireEvent.changeText(input(), "25:00");
    await fireEvent.press(setButton());

    expect(screen.getByText(t("umrahMode.miqat.flightInvalid"))).toBeTruthy();
    expect(onSetTravel).not.toHaveBeenCalled();
  });

  it("saves the next occurrence of a valid time and clears the error", async () => {
    const onSetTravel = await renderCard({ travelMode: "air" });
    await fireEvent.press(setButton());
    expect(screen.getByText(t("umrahMode.miqat.flightInvalid"))).toBeTruthy();

    await fireEvent.changeText(input(), "14:30");
    await fireEvent.press(setButton());

    expect(screen.queryByText(t("umrahMode.miqat.flightInvalid"))).toBeNull();
    const expected = new Date(NOW);
    expected.setHours(14, 30, 0, 0);
    if (expected.getTime() < NOW.getTime() - 60 * 60_000) expected.setDate(expected.getDate() + 1);
    expect(onSetTravel).toHaveBeenCalledWith({
      travelMode: "air",
      flightMiqatAt: expected.toISOString(),
    });
  });

  it("saves from the keyboard's submit key on web", async () => {
    onPlatform({ OS: "web" });
    const onSetTravel = await renderCard({ travelMode: "air" });

    await fireEvent.changeText(input(), "9:05");
    await fireEvent(input(), "submitEditing");

    expect(onSetTravel).toHaveBeenCalledWith(
      expect.objectContaining({ travelMode: "air", flightMiqatAt: expect.any(String) }),
    );
  });

  it("counts down calmly while the crossing is more than 30 minutes away", async () => {
    const at = new Date(NOW.getTime() + 90 * 60_000).toISOString();
    await renderCard({ travelMode: "air", flightMiqatAt: at });

    expect(screen.getByTestId("callout-info")).toHaveTextContent(/90/);
  });

  it("warns within 30 minutes and keeps counting in the foreground", async () => {
    const at = new Date(NOW.getTime() + 30 * 60_000).toISOString();
    await renderCard({ travelMode: "air", flightMiqatAt: at });
    expect(screen.getByTestId("callout-warning")).toHaveTextContent(/30/);

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId("callout-warning")).toHaveTextContent(/29/);
  });

  it("says the flight is at the miqat once the time has come, and can clear it", async () => {
    const at = new Date(NOW.getTime() - 60_000).toISOString();
    const onSetTravel = await renderCard({ travelMode: "air", flightMiqatAt: at });

    expect(screen.getByTestId("callout-warning")).toHaveTextContent(t("umrahMode.miqat.flightNow"));
    await fireEvent.press(screen.getByRole("button", { name: t("umrahMode.miqat.flightClear") }));
    expect(onSetTravel).toHaveBeenCalledWith({ flightMiqatAt: null });
  });

  it("formats the crossing time in English when no language is set", async () => {
    const language = i18n.language;
    const format = jest.spyOn(Date.prototype, "toLocaleTimeString");
    try {
      i18n.language = "";
      const at = new Date(NOW.getTime() + 90 * 60_000).toISOString();
      await renderCard({ travelMode: "air", flightMiqatAt: at });

      expect(format).toHaveBeenCalledWith("en", { hour: "numeric", minute: "2-digit" });
    } finally {
      i18n.language = language;
      format.mockRestore();
    }
  });

  it("falls back to HH:MM when the locale cannot format times", async () => {
    const format = jest.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(() => {
      throw new RangeError("bad locale");
    });
    try {
      const atDate = new Date(NOW.getTime() + 90 * 60_000);
      await renderCard({ travelMode: "air", flightMiqatAt: atDate.toISOString() });

      expect(screen.getByTestId("callout-info")).toHaveTextContent(
        t("umrahMode.miqat.flightCountdown", {
          minutes: 90,
          time: atDate.toTimeString().slice(0, 5),
        }),
      );
    } finally {
      format.mockRestore();
    }
  });
});
