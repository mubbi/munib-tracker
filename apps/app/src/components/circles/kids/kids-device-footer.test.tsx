import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { KidsDeviceFooter } from "@/components/circles/kids/kids-device-footer";
import {
  type ChildSessionMeta,
  clearChildSession,
  dismissGraduationPrompt,
  useChildSession,
} from "@/lib/circles/child-session";
import { makeChildProfile } from "@/test-support/circles";
import { mockRouter, resetExpoRouterMock } from "@/test-support/mocks/expo-router";
import { renderWithTheme } from "@/test-support/render";

jest.mock("expo-router", () => require("@/test-support/mocks/expo-router").expoRouterMock);
jest.mock("@/components/ui/sheet", () => require("@/test-support/mocks/sheet").sheetMock);
jest.mock("@/lib/circles/child-session", () => ({
  useChildSession: jest.fn(),
  clearChildSession: jest.fn(async () => undefined),
  dismissGraduationPrompt: jest.fn(async () => undefined),
}));

const OFFER = "You're growing up! You can move to your own account.";
const REPROMPT =
  "You can move to your own account whenever you're ready. Schools differ on the age of maturity (bulugh); its signs are the real marker.";

function setMeta(meta: Partial<ChildSessionMeta> | null) {
  jest.mocked(useChildSession).mockReturnValue({ status: "ready", token: "t", meta } as never);
}

beforeEach(() => {
  resetExpoRouterMock();
  jest.mocked(clearChildSession).mockClear();
  jest.mocked(dismissGraduationPrompt).mockClear();
  setMeta({});
});

describe("KidsDeviceFooter graduation offer", () => {
  // Ages are computed from the birth year against "now".
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-06-15T12:00:00.000Z") });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("is hidden until the server makes graduation available", async () => {
    await renderWithTheme(
      <KidsDeviceFooter
        child={makeChildProfile({ birthYear: 2012, graduationAvailable: false })}
      />,
    );
    expect(screen.queryByText(OFFER)).toBeNull();
    expect(screen.queryByText("Move to my own account")).toBeNull();
  });

  it("is hidden for a young child the parent hasn't unlocked", async () => {
    await renderWithTheme(
      <KidsDeviceFooter child={makeChildProfile({ birthYear: 2018, graduationAvailable: true })} />,
    );
    expect(screen.queryByText(OFFER)).toBeNull();
  });

  it("offers it early once a parent unlocks it, and opens the graduate flow", async () => {
    await renderWithTheme(
      <KidsDeviceFooter
        child={makeChildProfile({
          birthYear: 2018,
          graduationUnlocked: true,
          graduationAvailable: true,
        })}
      />,
    );
    expect(screen.getByText(OFFER)).toBeTruthy();
    await fireEvent.press(screen.getByText("Move to my own account"));
    expect(mockRouter.push).toHaveBeenCalledWith("/kids/graduate");
  });

  it("remembers 'Not now' for the current stage", async () => {
    await renderWithTheme(
      <KidsDeviceFooter child={makeChildProfile({ birthYear: 2012, graduationAvailable: true })} />,
    );
    await fireEvent.press(screen.getByText("Not now"));
    expect(dismissGraduationPrompt).toHaveBeenCalledWith("offer");
  });

  it("re-prompts at 15 with its own copy", async () => {
    await renderWithTheme(
      <KidsDeviceFooter child={makeChildProfile({ birthYear: 2010, graduationAvailable: true })} />,
    );
    expect(screen.getByText(REPROMPT)).toBeTruthy();
    await fireEvent.press(screen.getByText("Not now"));
    expect(dismissGraduationPrompt).toHaveBeenCalledWith("reprompt");
  });

  it("stays hidden after the offer was dismissed", async () => {
    setMeta({ graduationDismissed: "offer" });
    await renderWithTheme(
      <KidsDeviceFooter child={makeChildProfile({ birthYear: 2012, graduationAvailable: true })} />,
    );
    expect(screen.queryByText(OFFER)).toBeNull();
  });

  it("still offers it when the session has no stored meta", async () => {
    setMeta(null);
    await renderWithTheme(
      <KidsDeviceFooter child={makeChildProfile({ birthYear: 2012, graduationAvailable: true })} />,
    );
    expect(screen.getByText(OFFER)).toBeTruthy();
  });
});

describe("KidsDeviceFooter unlink", () => {
  it("asks first, then clears the child session and goes home", async () => {
    await renderWithTheme(<KidsDeviceFooter child={makeChildProfile()} />);
    expect(screen.queryByText("Unlink this device?")).toBeNull();
    await fireEvent.press(screen.getByText("Unlink this device"));
    expect(screen.getByText("Unlink this device?")).toBeTruthy();
    const buttons = screen.getAllByText("Unlink this device");
    await fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/"));
    expect(clearChildSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Unlink this device?")).toBeNull();
  });

  it("cancel keeps the device linked", async () => {
    await renderWithTheme(<KidsDeviceFooter child={makeChildProfile()} />);
    await fireEvent.press(screen.getByText("Unlink this device"));
    await fireEvent.press(screen.getByText("Cancel"));
    expect(screen.queryByText("Unlink this device?")).toBeNull();
    expect(clearChildSession).not.toHaveBeenCalled();
  });
});
