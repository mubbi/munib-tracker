import type { ExcusedReason, UmrahSession, UmrahStep } from "@munib-tracker/shared/types";
import { createUmrahSession } from "@munib-tracker/shared/utils";
import { act, fireEvent, screen } from "@testing-library/react-native";

import { MiqatCard } from "@/components/umrah/miqat-card";
import { UmrahStepPanel } from "@/components/umrah/umrah-step-panel";
import i18n from "@/i18n";
import { umrahSessionActions } from "@/stores/umrah-session-store";
import { lastProps } from "@/test-support/mock-calls";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/lib/haptics", () => require("@/test-support/mocks/haptics").hapticsMock);
jest.mock("@/components/umrah/dua-by-ref", () => ({
  DuaByRef: require("@/test-support/mocks/stub-component").stubComponent("dua-by-ref"),
}));
jest.mock("@/components/fiqh/guide-madhhab-notes", () => ({
  GuideMadhhabNotes: require("@/test-support/mocks/stub-component").stubComponent("madhhab-notes"),
}));
jest.mock("@/components/umrah/miqat-card", () => ({
  MiqatCard: jest.fn(() => {
    const { Text } = require("react-native");
    return <Text>miqat-card</Text>;
  }),
}));
jest.mock("@/stores/umrah-session-store", () => ({
  umrahSessionActions: {
    countRound: jest.fn(async () => undefined),
    undoRound: jest.fn(async () => undefined),
    setTravel: jest.fn(async () => undefined),
    setHairChoice: jest.fn(async () => undefined),
  },
  useUmrahSessionActions: () =>
    jest.requireMock("@/stores/umrah-session-store").umrahSessionActions,
}));

const STARTED = "2026-03-01T09:00:00.000Z";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);

function buildSession(step: UmrahStep, overrides: Partial<UmrahSession> = {}): UmrahSession {
  return { ...createUmrahSession("s1", STARTED), step, ...overrides };
}

async function renderPanel(
  session: UmrahSession,
  {
    excusedReason = null,
    readOnly,
  }: { excusedReason?: ExcusedReason | null; readOnly?: boolean } = {},
) {
  await renderWithTheme(
    <UmrahStepPanel session={session} excusedReason={excusedReason} readOnly={readOnly} />,
  );
}

const pressRow = (label: string) => fireEvent.press(screen.getByRole("button", { name: label }));

beforeEach(() => {
  resetExpoRouterMock();
  jest.clearAllMocks();
});
afterEach(() => jest.useRealTimers());

describe("UmrahStepPanel", () => {
  it("prepare: shows the intention and links the checklist, prohibitions and guide", async () => {
    await renderPanel(buildSession("prepare"));

    expect(screen.getByText(t("umrahMode.prepare.intention"))).toBeTruthy();
    await pressRow(t("umrahMode.prepare.checklist"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/umrah/checklist");
    await pressRow(t("umrahMode.prepare.prohibitions"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/hajj/ihram-prohibitions");
    await pressRow(t("umrahMode.readGuide"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/hajj/prep-packing");
    expect(screen.getByText("dua-by-ref")).toBeTruthy();
  });

  it("ihram: links the prohibitions of ihram", async () => {
    await renderPanel(buildSession("ihram"));

    expect(screen.queryByText(t("umrahMode.prepare.intention"))).toBeNull();
    await pressRow(t("umrahMode.prepare.prohibitions"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/hajj/ihram-prohibitions");
  });

  it("miqat: shows the miqat tools and saves travel changes", async () => {
    const session = buildSession("miqat");
    await renderPanel(session);

    expect(screen.getByText("miqat-card")).toBeTruthy();
    const props = lastProps(MiqatCard);
    expect(props.session).toBe(session);
    props.onSetTravel({ travelMode: "air" });
    expect(umrahSessionActions.setTravel).toHaveBeenCalledWith({ travelMode: "air" });
  });

  it("miqat: hides the location tools when read-only", async () => {
    await renderPanel(buildSession("miqat"), { readOnly: true });

    expect(screen.queryByText("miqat-card")).toBeNull();
  });

  it("halq: defaults the men's choice to shaving and saves a change", async () => {
    await renderPanel(buildSession("halq_taqsir"));

    expect(screen.getByRole("radio", { name: t("umrahMode.halq.halq") })).toBeChecked();
    await fireEvent.press(screen.getByRole("radio", { name: t("umrahMode.halq.taqsir") }));
    expect(umrahSessionActions.setHairChoice).toHaveBeenCalledWith("taqsir");
    expect(screen.getByText(t("umrahMode.halq.womenBody"))).toBeTruthy();
    expect(screen.getByText("madhhab-notes")).toBeTruthy();
  });

  it("halq: shows a saved choice", async () => {
    await renderPanel(buildSession("halq_taqsir", { hairChoice: "taqsir" }));

    expect(screen.getByRole("radio", { name: t("umrahMode.halq.taqsir") })).toBeChecked();
  });

  it("halq: read-only shows the guidance without the choice", async () => {
    await renderPanel(buildSession("halq_taqsir"), { readOnly: true });

    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(t("umrahMode.halq.menBody"))).toBeTruthy();
  });

  it("tawaf during hayd: locks the step, hides the counter and links the hayd guide", async () => {
    await renderPanel(buildSession("tawaf"), { excusedReason: "hayd" });

    expect(screen.getByTestId("umrah-step-locked")).toBeTruthy();
    expect(screen.getByText(t("umrahMode.lock.tawaf_purity"))).toBeTruthy();
    expect(screen.queryByTestId("umrah-counter-tawaf")).toBeNull();
    await pressRow(t("umrahMode.lock.haydGuide"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/hayd");
  });

  it("tawaf: counts and undoes circuits through the session actions", async () => {
    await renderPanel(buildSession("tawaf", { tawafLaps: 2 }));

    expect(screen.getByText(t("umrahMode.tawaf.startHint"))).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: t("umrahMode.counter.tileCount.tawaf", { number: 3 }) }),
    );
    expect(umrahSessionActions.countRound).toHaveBeenCalledWith("tawaf");
    await fireEvent.press(screen.getByRole("button", { name: t("umrahMode.counter.undo") }));
    expect(umrahSessionActions.undoRound).toHaveBeenCalledWith("tawaf");
  });

  it("tawaf: shows the duas, doubt guidance and madhhab notes", async () => {
    await renderPanel(buildSession("tawaf"));

    expect(screen.getByText(t("umrahMode.tawaf.doubtBody"))).toBeTruthy();
    expect(screen.getByText("madhhab-notes")).toBeTruthy();
    await pressRow(t("umrahMode.tawaf.myDuas"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/dua/favorites");
  });

  it("tawaf: the lap timer starts from entering the step when no circuit is counted", async () => {
    jest.useFakeTimers({ now: new Date("2026-03-01T10:02:05.000Z") });
    await renderPanel(
      buildSession("tawaf", { log: [{ step: "tawaf", at: "2026-03-01T10:00:00.000Z" }] }),
    );

    expect(screen.queryByText("2:05")).toBeNull();
    await act(async () => {
      await fireEvent.press(screen.getByRole("switch", { name: t("umrahMode.counter.timer") }));
    });
    expect(screen.getByText("2:05")).toBeTruthy();
  });

  it("sa'i: counts courses, times from the last counted course and notes purity", async () => {
    jest.useFakeTimers({ now: new Date("2026-03-01T10:10:30.000Z") });
    await renderPanel(
      buildSession("sai", {
        tawafLaps: 7,
        saiLaps: 1,
        saiLapTimes: ["2026-03-01T10:10:00.000Z"],
        log: [{ step: "sai", at: "2026-03-01T10:05:00.000Z" }],
      }),
    );

    expect(screen.getByText(t("umrahMode.sai.startHint"))).toBeTruthy();
    expect(screen.getByText(t("umrahMode.sai.purityNote"))).toBeTruthy();
    await fireEvent.press(screen.getByRole("switch", { name: t("umrahMode.counter.timer") }));
    // The counted course took 5:00; the one in progress started 30 s ago.
    expect(screen.getByText("5:00")).toBeTruthy();
    expect(screen.getByText("0:30")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: t("umrahMode.counter.tileCount.sai", { number: 2 }) }),
    );
    expect(umrahSessionActions.countRound).toHaveBeenCalledWith("sai");
    expect(screen.queryByText(t("umrahMode.tawaf.doubtBody"))).toBeNull();
  });

  it("sa'i read-only: shows progress without the timer switch", async () => {
    await renderPanel(buildSession("sai", { tawafLaps: 7, saiLaps: 3 }), { readOnly: true });

    expect(screen.getByTestId("umrah-counter-sai")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("complete: offers duas and no guide link", async () => {
    await renderPanel(buildSession("complete"));

    expect(screen.getByText(t("umrahMode.complete.duaBody"))).toBeTruthy();
    await pressRow(t("umrahMode.complete.browseDuas"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/dua");
    await pressRow(t("umrahMode.tawaf.myDuas"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/dua/favorites");
    expect(screen.queryByRole("button", { name: t("umrahMode.readGuide") })).toBeNull();
  });
});
