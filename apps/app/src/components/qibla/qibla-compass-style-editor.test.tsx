import { act, fireEvent, screen } from "@testing-library/react-native";

import { preferencesStore } from "@/stores/preferences-store";
import { ancestorProps } from "@/test-support/fiber";
import { usePlatform } from "@/test-support/platform";
import { resetPreferences, setPreferences } from "@/test-support/preferences";
import { renderWithTheme } from "@/test-support/render";
import { flattenStyle } from "@/test-support/style";

import { QiblaCompassStyleEditor, qiblaCardWidth } from "./qibla-compass-style-editor";

const NAMES = [
  "Classic",
  "Minimal",
  "Mariner",
  "Precision",
  "Astrolabe",
  "Mihrab",
  "Radar",
  "Night sky",
  "Bold arrow",
];

describe("QiblaCompassStyleEditor", () => {
  afterEach(async () => {
    await resetPreferences();
  });

  it("offers every style with Classic selected by default", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor />);
    for (const name of NAMES) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Classic" })).toBeSelected();
    expect(
      screen.getByText(
        "The original dial with soft rings, cardinal points and the Kaaba on the rim.",
      ),
    ).toBeTruthy();
  });

  it("writes the chosen style to the synced preferences", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor />);
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Night sky" }));
    });
    expect(preferencesStore.getState().prefs.qiblaCompassStyle).toBe("night");
    expect(screen.getByRole("button", { name: "Night sky" })).toBeSelected();
    expect(
      screen.getByText("A starlit sky where the Kaaba shines as the brightest star."),
    ).toBeTruthy();
  });

  it("falls back to Classic for a style this build doesn't know", async () => {
    // e.g. synced from a newer client.
    await setPreferences({ qiblaCompassStyle: "hologram" as never });
    await act(async () => {
      await preferencesStore.getState().update({ qiblaCompassStyle: "hologram" as never });
    });
    await renderWithTheme(<QiblaCompassStyleEditor />);
    expect(screen.getByRole("button", { name: "Classic" })).toBeSelected();
  });
});

describe("qiblaCardWidth", () => {
  it("fits whole cards in a row with no ragged gap", () => {
    expect(qiblaCardWidth(328)).toBe(104); // 3 per row on a phone
    expect(qiblaCardWidth(600)).toBe(113); // 5 per row on a tablet sheet
    expect(qiblaCardWidth(80)).toBe(80); // never fewer than one
  });
});

/** Calls the editor with no props at all (its `= {}` default). */
function BareEditor() {
  return QiblaCompassStyleEditor();
}

const CLASSIC_DESC = "The original dial with soft rings, cardinal points and the Kaaba on the rim.";
const NIGHT_DESC = "A starlit sky where the Kaaba shines as the brightest star.";

/** Props of the nearest ancestor of `host` that carries `key`. */
const propsWith = (name: string, key: string) =>
  ancestorProps(screen.getByRole("button", { name }), (props) => key in props);

describe("QiblaCompassStyleEditor interactions", () => {
  afterEach(async () => {
    await resetPreferences();
  });

  it("renders with its defaults when called without props", async () => {
    await renderWithTheme(<BareEditor />);
    expect(screen.getByRole("button", { name: "Classic" })).toBeSelected();
  });

  it("previews a hovered style and restores the selection on hover out", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor />);
    const night = screen.getByRole("button", { name: "Night sky" });
    await fireEvent(night, "hoverIn", {});
    expect(screen.getByText(NIGHT_DESC)).toBeTruthy();
    await fireEvent(night, "hoverOut", {});
    expect(screen.getByText(CLASSIC_DESC)).toBeTruthy();
  });

  it("sizes the cards to fill the measured row", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor />);
    const cardWrapper = () =>
      ancestorProps<{ style: unknown }>(
        screen.getByRole("button", { name: "Classic" }),
        (props) => "width" in flattenStyle(props.style as never) && !("onPress" in props),
      );
    const grid = ancestorProps<{ onLayout: (e: unknown) => void }>(
      screen.getByRole("button", { name: "Classic" }),
      (props) => typeof props.onLayout === "function",
    );
    await act(async () => {
      grid.onLayout({ nativeEvent: { layout: { width: 328, height: 400 } } });
    });
    expect(flattenStyle(cardWrapper().style as never).width).toBe(104);
  });

  it("never asks for TV preferred focus off TV", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor focusSelected />);
    expect(() => propsWith("Classic", "hasTVPreferredFocus")).toThrow();
  });
});

describe("QiblaCompassStyleEditor on TV", () => {
  usePlatform({ isTV: true });

  afterEach(async () => {
    await resetPreferences();
  });

  it("gives only the selected card the initial focus in the style sheet", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor focusSelected />);
    expect(propsWith("Classic", "hasTVPreferredFocus").hasTVPreferredFocus).toBe(true);
    expect(() => propsWith("Night sky", "hasTVPreferredFocus")).toThrow();
  });

  it("skips preferred focus when the editor is embedded in Settings", async () => {
    await renderWithTheme(<QiblaCompassStyleEditor />);
    expect(() => propsWith("Classic", "hasTVPreferredFocus")).toThrow();
  });
});
