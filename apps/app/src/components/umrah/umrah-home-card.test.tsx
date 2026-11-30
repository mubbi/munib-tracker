import type { UmrahSession, UmrahStep } from "@munib-tracker/shared/types";
import { createUmrahSession } from "@munib-tracker/shared/utils";
import { fireEvent, screen } from "@testing-library/react-native";

import {
  UMRAH_HOME_MODULE,
  UmrahHomeCard,
  useShowUmrahHomeCard,
} from "@/components/umrah/umrah-home-card";
import i18n from "@/i18n";
import { UMRAH_STEP_COUNT, umrahStepNumber } from "@/lib/umrah/steps";
import { useEnsureUmrahSessionsLoaded } from "@/stores/umrah-session-store";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { usePlatformSwitch } from "@/test-support/platform";
import { renderHookWithTheme, renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);

let mockActiveSession: UmrahSession | null = null;
jest.mock("@/stores/umrah-session-store", () => ({
  useEnsureUmrahSessionsLoaded: jest.fn(),
  useActiveUmrahSession: () => mockActiveSession,
}));

const session = (step: UmrahStep, overrides: Partial<UmrahSession> = {}): UmrahSession => ({
  ...createUmrahSession("s1", "2026-03-01T09:00:00.000Z"),
  step,
  ...overrides,
});

beforeEach(() => {
  mockActiveSession = null;
  resetExpoRouterMock();
  jest.mocked(useEnsureUmrahSessionsLoaded).mockClear();
});

describe("useShowUmrahHomeCard", () => {
  const onPlatform = usePlatformSwitch();
  const show = async (hidden: string[] = []) =>
    (await renderHookWithTheme(() => useShowUmrahHomeCard(new Set(hidden)))).result.current;

  it("loads the sessions and hides the card when no Umrah is in progress", async () => {
    expect(await show()).toBe(false);
    expect(useEnsureUmrahSessionsLoaded).toHaveBeenCalled();
  });

  it("shows the card while a session is in progress", async () => {
    mockActiveSession = session("tawaf");
    expect(await show()).toBe(true);
  });

  it("respects the Customize home toggle", async () => {
    mockActiveSession = session("tawaf");
    expect(await show([UMRAH_HOME_MODULE])).toBe(false);
  });

  it("never shows on TV", async () => {
    onPlatform({ isTV: true });
    mockActiveSession = session("tawaf");
    expect(await show()).toBe(false);
  });
});

describe("UmrahHomeCard", () => {
  const stepLine = (step: UmrahStep) =>
    `${i18n.t("umrahMode.stepOf", { number: umrahStepNumber(step), total: UMRAH_STEP_COUNT })} · ${i18n.t(`umrahMode.step.${step}.title`)}`;

  it("renders nothing without an active session", async () => {
    await renderWithTheme(<UmrahHomeCard />);
    expect(screen.queryByText(i18n.t("umrahMode.home.title"))).toBeNull();
  });

  it.each([
    ["tawaf", { tawafLaps: 3 }, i18n.t("umrahMode.home.tawaf", { number: 3 })],
    ["sai", { tawafLaps: 7, saiLaps: 5 }, i18n.t("umrahMode.home.sai", { number: 5 })],
  ] as const)("shows the %s count", async (step, overrides, count) => {
    mockActiveSession = session(step, overrides);
    await renderWithTheme(<UmrahHomeCard />);

    expect(screen.getByText(stepLine(step))).toBeTruthy();
    expect(screen.getByText(count)).toBeTruthy();
  });

  it("shows only the step on other steps and continues to Umrah mode", async () => {
    mockActiveSession = session("miqat");
    await renderWithTheme(<UmrahHomeCard />);

    expect(screen.getByText(stepLine("miqat"))).toBeTruthy();
    expect(screen.queryByText(/of 7/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: i18n.t("umrahMode.home.continue") }));
    expect(mockRouter.push).toHaveBeenCalledWith("/umrah");
  });
});
